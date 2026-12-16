FROM node:24

WORKDIR /app

COPY package*.json /app

COPY scripts/install-sqlite.js scripts/sqlite-sha256.json /app/scripts/
RUN npm i

COPY . /app

EXPOSE 1776
EXPOSE 1777

VOLUME ["/app/data"]

CMD [ "npm", "start" ]
