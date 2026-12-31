const socket = io();

const form = document.getElementById("chatForm");
const input = document.getElementById("messageInput");
const messages = document.getElementById("messages");
const statusText = document.getElementById("status");

const username = prompt("Enter your username:") || "Player";

socket.on("connect", () => {
  statusText.textContent = "Online";
  socket.emit("join", username);
});

socket.on("disconnect", () => {
  statusText.textContent = "Offline";
});

form.addEventListener("submit", (e) => {
  e.preventDefault();

  const message = input.value.trim();

  if (!message) return;

  socket.emit("sendMessage", {
    username,
    message
  });

  input.value = "";
});

socket.on("receiveMessage", (data) => {
  displayMessage(data);
});

function displayMessage(data) {
  const box = document.createElement("div");

  box.className =
    "message " +
    (data.username === username ? "mine" : "");

  const name = document.createElement("strong");
  name.textContent = data.username;

  const content = document.createElement("p");
  content.textContent = data.message;

  const time = document.createElement("small");
  time.textContent = new Date(data.time).toLocaleTimeString();

  box.append(name, content, time);

  if (data.username === username) {
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.className = "delete-btn";

    del.onclick = () => {
      box.remove();
    };

    box.appendChild(del);
  }

  messages.appendChild(box);
  messages.scrollTop = messages.scrollHeight;
}

function addEmoji(emoji) {
  input.value += emoji;
  input.focus();
}