FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY models.js server.js ./
COPY public ./public
RUN npm run models
ENV HOST=0.0.0.0
USER node
EXPOSE 3000
CMD ["node","server.js"]
