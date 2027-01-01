FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY cloud ./cloud
RUN mkdir data && chown node:node data
USER node
ENV DATA_DIR=/app/data HOST=0.0.0.0 PORT=7400
VOLUME /app/data
EXPOSE 7400
HEALTHCHECK --interval=30s --timeout=4s CMD wget -qO- http://127.0.0.1:7400/healthz || exit 1
CMD ["node", "cloud/index.js"]
