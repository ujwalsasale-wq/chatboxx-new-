
require("dotenv").config();

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const mongoose = require("mongoose");

const Message = require("./models/Message");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  maxHttpBufferSize: 10 * 1024
});

// FRONTEND
app.use(express.static(path.join(__dirname, "..", "frontend")));

app.get("/health", (req, res) => {
  res.json({
    server: "running",
    mongodb: mongoose.connection.readyState === 1
      ? "connected"
      : "disconnected"
  });
});

// ROOMS
const rooms = new Map();

function validRoom(roomId) {
  return typeof roomId === "string" &&
    /^[a-zA-Z0-9_-]{3,30}$/.test(roomId);
}

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      players: new Map()
    });
  }

  return rooms.get(roomId);
}

// SOCKET CONNECTION
io.on("connection", (socket) => {

  console.log("Player connected:", socket.id);

  // JOIN ROOM
  socket.on("join-room", async (data, callback) => {

    const reply = typeof callback === "function"
      ? callback
      : () => {};

    try {
      if (socket.data.roomId) {
        return reply({
          ok: false,
          error: "Already joined a room."
        });
      }

      const roomId = data?.roomId;

      const username = String(data?.username || "Player")
        .trim()
        .slice(0, 20);

      if (!validRoom(roomId) || !username) {
        return reply({
          ok: false,
          error: "Invalid room or username."
        });
      }

      const room = getRoom(roomId);

      if (room.players.size >= 2) {
        return reply({
          ok: false,
          error: "Room is full."
        });
      }

      // Reserve player
      room.players.set(socket.id, username);

      socket.data.roomId = roomId;
      socket.data.username = username;

      socket.join(roomId);

      // Load old messages
      const cutoff = new Date(
        Date.now() - 30 * 24 * 60 * 60 * 1000
      );

      const history = await Message.find({
        roomId,
        createdAt: { $gt: cutoff }
      })
        .sort({ createdAt: 1 })
        .limit(100)
        .lean();

      reply({
        ok: true,
        roomId,
        history: history.map(message => ({
          id: message._id.toString(),
          username: message.username,
          text: message.text,
          time: message.createdAt.toISOString()
        })),
        players: room.players.size
      });

      io.to(roomId).emit("players-update", {
        count: room.players.size
      });

      socket.to(roomId).emit("system-message", {
        text: username + " joined the chat."
      });

      console.log(username + " joined " + roomId);

    } catch (error) {

      console.error("Join room error:", error);

      const roomId = socket.data.roomId;

      if (roomId) {
        const room = rooms.get(roomId);

        if (room) {
          room.players.delete(socket.id);

          if (room.players.size === 0) {
            rooms.delete(roomId);
          }
        }

        socket.leave(roomId);

        delete socket.data.roomId;
        delete socket.data.username;
      }

      reply({
        ok: false,
        error: "Could not join room."
      });
    }
  });

  // SEND MESSAGE
  socket.on("send-message", async (data) => {

    const roomId = socket.data.roomId;
    const username = socket.data.username;

    if (!roomId || !username) return;

    const text = typeof data?.text === "string"
      ? data.text.trim()
      : "";

    if (!text || text.length > 500) return;

    const room = rooms.get(roomId);

    if (!room || !room.players.has(socket.id)) return;

    // Rate limit
    const now = Date.now();

    if (
      socket.data.lastMessage &&
      now - socket.data.lastMessage < 400
    ) {
      return;
    }

    socket.data.lastMessage = now;

    try {

      // Save in MongoDB
      const savedMessage = await Message.create({
        roomId,
        username,
        text
      });

      const message = {
        id: savedMessage._id.toString(),
        username: savedMessage.username,
        text: savedMessage.text,
        time: savedMessage.createdAt.toISOString()
      };

      // Send to both players
      io.to(roomId).emit("new-message", message);

      console.log("Message saved:", username, text);

    } catch (error) {

      console.error("Message save error:", error);

      socket.emit("chat-error", {
        error: "Message could not be saved."
      });
    }
  });

  // DISCONNECT
  socket.on("disconnect", () => {

    const roomId = socket.data.roomId;
    const username = socket.data.username;

    if (!roomId) return;

    const room = rooms.get(roomId);

    if (room) {

      room.players.delete(socket.id);

      io.to(roomId).emit("players-update", {
        count: room.players.size
      });

      io.to(roomId).emit("system-message", {
        text: (username || "Player") + " left the chat."
      });

      if (room.players.size === 0) {
        rooms.delete(roomId);
      }
    }

    console.log("Player disconnected:", socket.id);
  });

});

// START SERVER
async function startServer() {

  try {

    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI missing in .env");
    }

    await mongoose.connect(process.env.MONGODB_URI);

    console.log("MongoDB Connected Successfully!");

    // Auto delete after 30 days
    await Message.collection.createIndex(
      { createdAt: 1 },
      { expireAfterSeconds: 2592000 }
    );

    console.log("30 Days Auto Delete Enabled!");

    const PORT = process.env.PORT || 3000;

    server.listen(PORT, "0.0.0.0", () => {
      console.log(
        "Chess Chat Server running on port " + PORT
      );
    });

  } catch (error) {

    console.error("Server startup failed:", error.message);

    process.exit(1);
  }
}

startServer();
