mod models;
mod rooms;
use axum::{
    extract::{
        ws::{CloseFrame, Message, WebSocket},
        State, WebSocketUpgrade,
    },
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde_json::Value;
use std::{
    env,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{mpsc, Semaphore},
    time::{interval, sleep, timeout},
};

struct App {
    rooms: Mutex<rooms::Rooms>,
    slots: Arc<Semaphore>,
    origin: Option<String>,
    ice: Value,
}

async fn asset(uri: Uri) -> Response {
    let (mime, bytes, cache) = match uri.path() {
        "/" | "/index.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../public/index.html").to_vec(),
            "no-store",
        ),
        "/app.js" => (
            "text/javascript",
            include_bytes!("../public/app.js").to_vec(),
            "no-store",
        ),
        "/pcm.js" => (
            "text/javascript",
            include_bytes!("../public/pcm.js").to_vec(),
            "no-store",
        ),
        "/bangla.js" => ("text/javascript",include_bytes!("../public/bangla.js").to_vec(),"no-store"),
        "/bangla.json" => ("application/json",include_bytes!("../public/bangla.json").to_vec(),"no-store"),
        "/speech.js" => (
            "text/javascript",
            include_bytes!("../public/speech.js").to_vec(),
            "no-store",
        ),
        "/style.css" => (
            "text/css",
            include_bytes!("../public/style.css").to_vec(),
            "no-store",
        ),
        path => {
            let file = path.strip_prefix("/models/").unwrap_or_default();
            if !models::FILES.iter().any(|(f, _)| *f == file) && !models::bangla().contains_key(file) {
                return StatusCode::NOT_FOUND.into_response();
            }
            let Ok(data) = tokio::fs::read(models::dir().join(file)).await else {
                return StatusCode::NOT_FOUND.into_response();
            };
            (
                if file.ends_with("wasm") {
                    "application/wasm"
                } else if file.ends_with(".js") || file.ends_with(".mjs") {
                    "text/javascript"
                } else {
                    "application/octet-stream"
                },
                data,
                "private,max-age=86400",
            )
        }
    };
    ([("Content-Type",mime),("Cache-Control",cache),("Referrer-Policy","no-referrer"),("X-Content-Type-Options","nosniff"),("Content-Security-Policy","default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")],bytes).into_response()
}
async fn signal(State(app): State<Arc<App>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let host = headers
        .get("host")
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    let expected = app
        .origin
        .clone()
        .unwrap_or_else(|| format!("http://{host}"));
    if headers.get("origin").and_then(|h| h.to_str().ok()) != Some(expected.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(permit) = app.slots.clone().try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_message_size(24000)
        .max_frame_size(24000)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            visit(socket, app).await;
        })
}
async fn write(ws: &mut WebSocket, m: Message) -> bool {
    matches!(
        timeout(Duration::from_secs(5), ws.send(m)).await,
        Ok(Ok(()))
    )
}
async fn visit(mut ws: WebSocket, app: Arc<App>) {
    let (tx, mut rx) = mpsc::channel(64);
    let Ok(Some(Ok(Message::Text(first)))) = timeout(Duration::from_secs(15), ws.recv()).await
    else {
        return;
    };
    let peer = tx.downgrade();
    let room = serde_json::from_str(&first)
        .ok()
        .and_then(|v| app.rooms.lock().unwrap().enter(&v, tx, &app.ice));
    let Some(id) = room else {
        write(
            &mut ws,
            Message::Close(Some(CloseFrame {
                code: 1008,
                reason: "Room unavailable".into(),
            })),
        )
        .await;
        return;
    };
    // Only the registry retains a strong sender so rejection and room deletion wake the reader.
    let lifetime = sleep(Duration::from_secs(90 * 60));
    tokio::pin!(lifetime);
    let mut beat = interval(Duration::from_secs(25));
    beat.tick().await;
    let mut alive = true;
    loop {
        tokio::select! {
        _=&mut lifetime=>break,
        _=beat.tick()=>{
        if !alive||!write(&mut ws,Message::Ping(Default::default())).await{break}
        alive=false;
        }
        out=rx.recv()=>{
        let Some(msg)=out else{break};
        if !write(&mut ws,Message::Text(msg.to_string().into())).await{break}
        }
        data=ws.recv()=>match data{
        Some(Ok(Message::Pong(_)))=>alive=true,
        Some(Ok(Message::Ping(_)))=>{},
        Some(Ok(Message::Text(raw)))=>{
        let Ok(msg)=serde_json::from_str(&raw) else{break};
        let Some(sender)=peer.upgrade() else{break};
        if app.rooms.lock().unwrap().route(&id,&sender,msg).is_none(){break}
        }
        _=>break
        }
        }
    }
    if let Some(sender) = peer.upgrade() {
        app.rooms.lock().unwrap().leave(&id, &sender)
    }
    write(&mut ws, Message::Close(None)).await;
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    match env::args().nth(1).as_deref() {
        Some("models") => return models::install(false),
        Some("bangla") => return models::install(true),
        Some(_) => return Err("Usage: medscript [models|bangla]".into()),
        None => {}
    }
    let ice: Value = serde_json::from_str(&env::var("ICE_SERVERS").unwrap_or("[]".into()))?;
    if !ice.is_array() {
        return Err("ICE_SERVERS must be a JSON array".into());
    }
    let app = Arc::new(App {
        rooms: Mutex::default(),
        slots: Arc::new(Semaphore::new(200)),
        origin: env::var("ORIGIN").ok().filter(|s| !s.is_empty()),
        ice,
    });
    let router = Router::new()
        .route("/signal", get(signal))
        .fallback(get(asset))
        .with_state(app);
    let host = env::var("HOST").unwrap_or("127.0.0.1".into());
    let port: u16 = env::var("PORT").unwrap_or("3000".into()).parse()?;
    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await?;
    println!(
        "MedEcho listening on port {}",
        listener.local_addr()?.port()
    );
    axum::serve(listener, router).await?;
    Ok(())
}

#[tokio::test]
async fn allowed_assets_only() {
    for (path, status) in [
        ("/", 200),
        ("/?new=1", 200),
        ("/speech.js", 200),
        ("/bangla.js", 200),
        ("/bangla.json", 200),
        ("/models/secret.js", 404),
        ("/models/secret.gz", 404),
        ("/.env", 404),
        ("/server.js", 404),
    ] {
        assert_eq!(asset(path.parse().unwrap()).await.status(), status);
    }
}
