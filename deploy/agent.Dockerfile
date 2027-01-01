FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
RUN mkdir data && chown node:node data
USER node
ENV DATA_DIR=/app/data
VOLUME /app/data
EXPOSE 8080 7340
CMD ["node", "src/index.js"]
