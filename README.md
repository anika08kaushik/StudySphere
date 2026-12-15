# StudySphere

## AI-Powered Collaborative Study Platform

StudySphere is an all-in-one collaborative study and productivity platform designed specifically for students.

It brings study groups, collaborative notes, secure document sharing, resource management, project management, communication, focus sessions, productivity tracking, and AI-powered study assistance into one centralized academic workspace.

---

# Features

- 👥 Study Groups
- 📝 Real-Time Collaborative Notes
- 🔐 Protected Document Sharing
- 📁 Shared Resource Locker
- 📋 Kanban Project Management
- 💬 Group Chat
- ⏱️ Virtual Focus Rooms
- 📊 Productivity Tracking
- 🔔 Notifications
- 📰 Activity Feed
- 🤖 AI-Powered Study Assistance
- 📅 Academic Calendar
- 🏫 Campus Study Room Booking *(planned/optional)*

---

# Tech Stack

## Frontend

- React
- Vite
- JavaScript
- Tailwind CSS
- React Router
- Axios
- Socket.io Client

## Backend

- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT
- bcrypt
- Socket.io

## Database

- MongoDB Atlas

## Development

- Git
- GitHub
- npm
- VS Code

## Planned / Feature-Specific Technologies

- AWS S3 / Firebase Storage
- Yjs
- Redis
- AI / RAG
- Vector Database
- Docker

---

# Project Architecture

```text
                         STUDYSPHERE
                              │
              ┌───────────────┴───────────────┐
              │                               │
              ▼                               ▼
       REACT FRONTEND                   BACKEND SERVER
       React + Vite                     Node.js + Express
       Tailwind CSS                     JWT + bcrypt
       React Router                     REST APIs
       Axios                            Socket.io
              │                               │
              │                               │
              ▼                               ▼
        ┌──────────────┐              ┌─────────────────┐
        │  Dashboard   │              │ Authentication  │
        │ Study Groups │              │ Business Logic  │
        │ Chat         │              │ REST APIs       │
        │ Documents    │              │ Real-Time Engine│
        └──────────────┘              └────────┬────────┘
                                               │
                                               ▼
                                        ┌──────────────┐
                                        │   MongoDB    │
                                        │    Atlas     │
                                        │              │
                                        │ Users        │
                                        │ Groups       │
                                        │ Tasks        │
                                        │ Messages     │
                                        │ Documents    │
                                        │ Sessions     │
                                        └──────────────┘

---

# Run Backend with nginx (Docker)

These commands run the backend behind nginx. nginx listens on port `80` and sends traffic to the backend on port `5000`.

## Start (after a laptop restart)

1. Start Docker Desktop.
2. From the project root, run:

```bash
docker compose up -d --build
```

3. Check that it works:

```bash
curl http://localhost/api/health
```

You should get `{"success":true,"message":"StudySphere API is running"}`.

## Temporary public link (Cloudflare quick tunnel)

The link stops when the laptop restarts, and a new start gives a new address.

Install once (if `cloudflared` is not installed):

```bash
mkdir -p "$HOME/.local/bin" && curl -L -sS -o "$HOME/.local/bin/cloudflared.exe" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
```

Start the tunnel:

```bash
"$HOME/.local/bin/cloudflared.exe" tunnel --url http://localhost:80 --protocol http2
```

Copy the `https://....trycloudflare.com` address from the output.

## Stop

```bash
taskkill //F //IM cloudflared.exe
docker compose down
```
