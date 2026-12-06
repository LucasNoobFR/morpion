"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const PAGE = path.join(__dirname, "morpion.html");
const rooms = new Map();
const lines = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

function outcome(board) {
  for (const line of lines) {
    if (board[line[0]] && line.every(index => board[index] === board[line[0]])) {
      return { winner: board[line[0]], winningLine: line };
    }
  }
  return board.every(Boolean) ? { winner: "draw", winningLine: [] } : null;
}

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function state(room) {
  return {
    type: "state",
    code: room.code,
    board: room.board,
    turn: room.turn,
    players: room.players.filter(Boolean).length,
    finished: room.finished,
    winningLine: room.winningLine,
    winner: room.winner
  };
}

function broadcast(room) {
  const message = state(room);
  room.players.forEach(player => { if (player) send(player, message); });
}

function makeCode() {
  let code;
  do { code = String(Math.floor(100000 + Math.random() * 900000)); }
  while (rooms.has(code));
  return code;
}

function error(socket, message) {
  send(socket, { type: "error", message });
}

function detach(socket) {
  const { room, mark } = socket;
  if (!room || rooms.get(room.code) !== room) return;
  room.players[mark === "X" ? 0 : 1] = null;
  socket.room = null;
  socket.mark = null;
  if (!room.players.some(Boolean)) rooms.delete(room.code);
  else broadcast(room);
}

const server = http.createServer((request, response) => {
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end("Method not allowed");
    return;
  }
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (url.pathname !== "/" && url.pathname !== "/morpion.html") {
    response.writeHead(404).end("Not found");
    return;
  }
  fs.readFile(PAGE, (err, content) => {
    if (err) {
      response.writeHead(500).end("Game file unavailable");
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' ws: wss:; base-uri 'none'; frame-ancestors 'none'"
    }).end(content);
  });
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
server.on("upgrade", (request, socket, head) => {
  if (new URL(request.url, "http://localhost").pathname !== "/ws") {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, client => sockets.emit("connection", client, request));
});

sockets.on("connection", client => {
  client.on("message", raw => {
    let message;
    try { message = JSON.parse(raw.toString()); }
    catch { error(client, "Message invalide."); return; }
    if (!message || typeof message.type !== "string") {
      error(client, "Message invalide.");
      return;
    }

    if (message.type === "create") {
      if (client.room) { error(client, "Tu es déjà dans une salle."); return; }
      const code = makeCode();
      const room = {
        code,
        board: Array(9).fill(""),
        turn: "X",
        players: [client, null],
        finished: false,
        winningLine: [],
        winner: null
      };
      rooms.set(code, room);
      client.room = room;
      client.mark = "X";
      send(client, { type: "joined", code, mark: "X" });
      broadcast(room);
      return;
    }

    if (message.type === "join") {
      const code = typeof message.code === "string" ? message.code : "";
      const room = rooms.get(code);
      if (!/^\d{6}$/.test(code) || !room) { error(client, "Salle introuvable. Vérifie le code."); return; }
      if (room.players[1]) { error(client, "Cette salle est déjà complète."); return; }
      if (client.room) detach(client);
      room.players[1] = client;
      client.room = room;
      client.mark = "O";
      send(client, { type: "joined", code, mark: "O" });
      broadcast(room);
      return;
    }

    if (message.type === "move") {
      const room = client.room;
      const index = message.index;
      if (!room || !Number.isInteger(index) || index < 0 || index > 8) {
        error(client, "Coup invalide.");
        return;
      }
      if (room.finished || room.turn !== client.mark || room.board[index]) {
        error(client, "Ce coup n’est pas autorisé.");
        return;
      }
      room.board[index] = client.mark;
      const result = outcome(room.board);
      if (result) {
        room.finished = true;
        room.winner = result.winner;
        room.winningLine = result.winningLine;
      } else {
        room.turn = room.turn === "X" ? "O" : "X";
      }
      broadcast(room);
      return;
    }

    error(client, "Action inconnue.");
  });
  client.on("close", () => detach(client));
  client.on("error", () => detach(client));
});

server.listen(PORT, HOST, () => {
  console.log(`Morpion prêt sur http://${HOST}:${PORT}`);
});

module.exports = { outcome };
