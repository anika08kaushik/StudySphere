# StudySphere

## AI-Powered Collaborative Study & Productivity Platform

StudySphere is an all-in-one collaborative study and productivity
platform designed to bring students' academic work into one centralized
workspace.

It combines study groups, collaborative notes, secure document sharing,
resource management, task management, real-time communication, focus
sessions, productivity tracking, and AI-powered study assistance.

Instead of switching between multiple applications to manage
assignments, share resources, communicate with teammates, and organize
study sessions, students can use StudySphere as a shared academic
workspace.

------------------------------------------------------------------------

## Features

### 1. Collaboration & Communication

-   Create and manage study groups.
-   Group-based access and membership management.
-   Real-time group chat and private messaging.
-   Collaborative notes.
-   Real-time collaborative document editing.
-   Notifications and activity updates.

### 2. Productivity & Focus

-   Task management and Kanban-style workflows.
-   Virtual focus rooms and focus sessions.
-   Productivity analytics and statistics.
-   Calendar events and scheduling.
-   Focus-related real-time interactions.

### 3. Resource Management

-   Shared Resource Locker for study materials.
-   File uploads and downloads.
-   Folder organization.
-   Resource search and search suggestions.
-   File sharing and permission management.
-   Document versioning and version history.
-   Document preview and collaborative editing.

### 4. AI-Powered Study Assistance

-   AI-powered document summarization.
-   Text extraction from supported document formats.
-   Structured summaries containing:
    -   Document Overview
    -   Key Points
    -   Important Terms
    -   Conclusion
-   Chunk-based processing for larger documents.
-   Background summary generation with status and progress tracking.
-   Summary caching and version-aware invalidation.

------------------------------------------------------------------------

## Technology Stack

  -----------------------------------------------------------------------
  Layer                               Technologies
  ----------------------------------- -----------------------------------
  Frontend                            React, Vite, JavaScript, Tailwind
                                      CSS

  Routing                             React Router

  API Communication                   Axios

  Rich Text Editor                    Tiptap

  Real-Time Collaboration             Yjs, y-protocols, Socket.IO

  Backend                             Node.js, Express.js

  Database                            MongoDB Atlas, Mongoose

  Authentication                      JWT, bcryptjs

  Real-Time Communication             Socket.IO

  File Storage                        AWS S3

  Document Processing                 PDF parsing, Mammoth (DOCX), TXT,
                                      Markdown

  AI Integration                      Ollama, Gemini API, OpenAI API

  Security                            Helmet, CORS, Authentication, Group
                                      Authorization, Rate Limiting

  Testing                             Jest, Node.js Test Runner

  Development                         npm Workspaces, Nodemon, ESLint,
                                      Git, GitHub
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# System Architecture

StudySphere follows a frontend-backend architecture. The React frontend
communicates with the Node.js and Express backend through REST APIs and
Socket.IO.

The backend manages authentication, authorization, business logic,
database operations, file storage, real-time communication, and
AI-powered document processing.

## High-Level Architecture Diagram

![StudySphere high-level architecture](docs/images/architecture.png)

``` mermaid
flowchart TB
    USER[Student / Group Member]

    subgraph FRONTEND["Frontend - React + Vite"]
        UI[User Interface]
        DASH[Dashboard]
        COLLAB[Groups & Collaboration]
        PRODUCTIVITY[Tasks & Focus]
        RESOURCE[Resource Locker]
        EDITOR[Tiptap Editor]
    end

    subgraph BACKEND["Backend - Node.js + Express"]
        API[REST API Layer]
        AUTH[JWT Authentication]
        AUTHZ[Group Authorization]
        SERVICES[Business Logic & Services]
        SOCKET[Socket.IO Server]
    end

    subgraph STORAGE["Data & Storage Layer"]
        DB[(MongoDB Atlas)]
        S3[(Private AWS S3 Bucket)]
    end

    subgraph AI["AI Processing Layer"]
        EXTRACT[Document Text Extraction]
        CHUNK[Document Chunking]
        SUMMARY[AI Summary Service]
        PROVIDER[Ollama / Gemini / OpenAI]
    end

    USER --> UI
    UI --> DASH
    UI --> COLLAB
    UI --> PRODUCTIVITY
    UI --> RESOURCE
    RESOURCE --> EDITOR

    UI -->|HTTP Requests| API
    UI <-->|WebSocket| SOCKET

    API --> AUTH
    AUTH --> AUTHZ
    AUTHZ --> SERVICES

    SERVICES --> DB
    SERVICES --> S3
    SOCKET --> SERVICES

    SERVICES --> EXTRACT
    EXTRACT --> CHUNK
    CHUNK --> SUMMARY
    SUMMARY --> PROVIDER
    SUMMARY --> DB
```

## Architecture Explanation

### Frontend Layer

The frontend is developed using React and Vite.

It provides the interface through which students interact with the
platform.

Major frontend modules include: - Dashboard - Study Groups - Chat and
Collaboration - Tasks and Kanban Board - Focus Rooms - Productivity
Analytics - Calendar - Resource Locker - Collaborative Document Editor -
AI Summary Viewer

Axios is used for communicating with backend REST APIs, while Socket.IO
Client handles real-time interactions.

### Backend Layer

The backend is developed using Node.js and Express.js.

It acts as the central application layer and handles: - API requests and
responses. - Authentication and authorization. - Group-based access
control. - Database operations. - File management. - Real-time
communication. - AI document-processing requests.

The backend also uses Helmet, CORS configuration, and rate-limiting
middleware for additional security.

### Database Layer

MongoDB Atlas is used as the primary database.

Mongoose provides the object data modeling layer for interacting with
MongoDB.

The database stores application information such as: - User
information. - Study groups and memberships. - Tasks and calendar
events. - Messages and notifications. - Resource metadata. - File
permissions and version information. - Collaborative document state. -
AI summary data.

### File Storage Layer

AWS S3 is used to store uploaded files.

The S3 bucket is configured as private. The backend manages file
uploads, retrieval, and deletion through the storage service.

MongoDB stores file metadata and references, while the actual file
objects remain in S3.

### Real-Time Communication Layer

Socket.IO enables real-time communication between connected users.

The backend registers separate socket handlers for: - Chat. -
Collaborative notes. - Resource document collaboration. - Focus-room
interactions.

Socket connections are authenticated using socket authentication
middleware.

### AI Processing Layer

The AI summarization service runs on the backend.

It processes uploaded documents, extracts their text, divides larger
documents into manageable chunks, and generates structured summaries
using the configured AI provider.

The system supports Ollama, Gemini, and OpenAI through explicit backend
configuration.

------------------------------------------------------------------------

# Major Workflows

## 1. Authentication Workflow

![Authentication workflow](docs/images/authentication.png)

``` mermaid
flowchart TD
    A[User Opens StudySphere] --> B[Register / Login]
    B --> C[Backend Authentication API]
    C --> D[Validate User Credentials]
    D --> E[OTP Verification if Required]
    E --> F[JWT Authentication]
    F --> G[Access Dashboard]
```

JWT is used to authenticate protected API requests. Password hashing is
handled using bcryptjs.

## 2. Resource Upload Workflow

![Resource upload workflow](docs/images/resource-upload.png)

``` mermaid
flowchart TD
    A[User Selects File] --> B[Frontend Upload Request]
    B --> C[Backend Authentication]
    C --> D[Group Authorization]
    D --> E[Validate File]
    E --> F[Upload to Private AWS S3]
    F --> G[Save File Metadata in MongoDB]
    G --> H[Return Upload Response]
    H --> I[Display Resource in Locker]
```

The backend stores the actual file in S3 and maintains its metadata,
group association, permissions, and version information in MongoDB.

## 3. Collaborative Editing Workflow

![Collaborative editing workflow](docs/images/collaborative-editing.png)

``` mermaid
flowchart TD
    A[User Opens Shared Document] --> B[Fetch Document State]
    B --> C[Initialize Tiptap Editor]
    C --> D[Yjs Collaborative State]
    D <-->|Real-Time Updates| E[Socket.IO]
    E <--> F[Other Group Members]
    D --> G[Persist Document State]
```

Yjs manages collaborative document state, while Tiptap provides the
rich-text editing interface. Socket.IO enables real-time communication
between collaborators.

## 4. AI Document Summarization Workflow

![AI document summarization workflow](docs/images/ai-summarization.png)

``` mermaid
flowchart TD
    A[User Selects AI Summary] --> B[Authenticated API Request]
    B --> C[Validate Group Access]
    C --> D[Retrieve File from S3]
    D --> E[Extract Document Text]
    E --> F{Is Document Empty or Unsupported?}
    F -->|Yes| G[Return Appropriate Error]
    F -->|No| H[Split Text into Chunks]
    H --> I[AI Provider Processes Chunks]
    I --> J[Combine and Structure Summary]
    J --> K[Save Summary and Version Metadata]
    K --> L[Frontend Displays Summary]
```

The AI summarization workflow supports: - PDF, DOCX, TXT, and Markdown
text extraction. - Validation for unsupported, empty, corrupted, and
scanned documents. - Chunk-based processing for large documents. -
Structured summary generation. - Background generation and progress
tracking. - Summary caching to avoid unnecessary repeated processing.

The structured summary includes an overview, key points, important
terms, and a conclusion.

------------------------------------------------------------------------

# Backend API Modules

All backend API modules are mounted under the `/api` prefix.

  -----------------------------------------------------------------------
  API Base Path                       Responsibility
  ----------------------------------- -----------------------------------
  `/api/health`                       Backend health check

  `/api/auth`                         Registration, login, and OTP
                                      verification

  `/api/users`                        User operations

  `/api/groups`                       Study groups and membership

  `/api/admin`                        Administrative routes

  `/api/tasks`                        Task management

  `/api/focus`                        Focus sessions and related features

  `/api/analytics`                    Productivity analytics

  `/api/private-chat`                 Private chat

  `/api/calendar`                     Calendar events

  `/api/files`                        File management, folders, sharing,
                                      permissions, versions, and AI
                                      summaries

  `/api`                              Message and notes routes

  `/api/notifications`                Notifications

  `/api/activities`                   Activity feed
  -----------------------------------------------------------------------

The file API also supports document access and updates, search
suggestions, sharing, permissions, file versioning, and AI summary
status/progress.

------------------------------------------------------------------------

# Repository Structure

``` text
StudySphere/
│
├── frontend/
│   └── React + Vite application
│
├── backend/
│   ├── src/
│   │   ├── config/          # Database configuration
│   │   ├── controllers/     # Request handlers
│   │   ├── middleware/      # Authentication, authorization, uploads
│   │   ├── models/          # Mongoose models
│   │   ├── routes/          # REST API routes
│   │   ├── services/        # Business logic, AI, storage, search
│   │   ├── sockets/         # Socket.IO handlers
│   │   └── server.js        # Backend entry point
│   │
│   └── test/                # Backend tests
│
├── package.json             # Root npm workspace configuration
└── README.md
```

------------------------------------------------------------------------

# Installation and Setup

## Prerequisites

Before running the project, make sure you have:

-   Node.js and npm installed.
-   MongoDB Atlas connection string or a MongoDB instance.
-   AWS S3 bucket and credentials for file-storage features.
-   SMTP configuration for OTP email delivery.
-   An AI provider configured if you want to use AI document
    summarization.

## 1. Clone the Repository

``` bash
git clone https://github.com/anika08kaushik/StudySphere.git
cd StudySphere
```

## 2. Install Dependencies

Run this command from the project root:

``` bash
npm install
```

The project uses npm workspaces for the frontend and backend.

## 4. Run the Application

Start both frontend and backend from the project root:

``` bash
npm run dev
```

Alternatively, start them separately.

Frontend:

``` bash
npm run dev:frontend
```

Backend:

``` bash
npm run dev:backend
```

The default local addresses are:

  Service          Address
  ---------------- ----------------------------------
  Frontend         http://localhost:5173
  Backend          http://localhost:5000
  Backend Health   http://localhost:5000/api/health

------------------------------------------------------------------------

# Available Scripts

### Root Scripts

  Command                  Description
  ------------------------ --------------------------------------
  `npm run dev`            Starts frontend and backend together
  `npm run dev:frontend`   Starts only the frontend
  `npm run dev:backend`    Starts only the backend
  `npm run build`          Builds the frontend
  `npm run lint`           Runs frontend ESLint

### Backend Scripts

Run these from the repository root with the backend workspace:

  -----------------------------------------------------------------------------
  Command                                   Description
  ----------------------------------------- -----------------------------------
  `npm start --workspace backend`           Starts the backend server

  `npm run seed --workspace backend`        Runs the database seed script

  `npm test --workspace backend`            Runs the backend test runner

  `npm run test:jest --workspace backend`   Runs the backend Jest test suite
  -----------------------------------------------------------------------------

------------------------------------------------------------------------

# AI Document Summarization

The AI summarization module is designed to help students understand
lengthy study materials without manually reading every section first.

### How it works

1.  A user selects a document from the Resource Locker.
2.  The backend checks authentication and group-level access.
3.  The document is retrieved from the configured storage service.
4.  Text is extracted from the supported document format.
5.  Larger documents are divided into chunks.
6.  The configured AI provider processes the document content.
7.  The results are combined into a structured summary.
8.  Summary information and document-version metadata are stored.
9.  The frontend displays the summary and can track background
    generation progress.

### Supported AI Providers

  Provider   Configuration
  ---------- ----------------------
  Ollama     `AI_PROVIDER=ollama`
  Gemini     `AI_PROVIDER=gemini`
  OpenAI     `AI_PROVIDER=openai`

The supplied backend example uses Ollama by default. Gemini and OpenAI
require their respective API keys.

There is no automatic cloud fallback. For cloud deployment, configure a
provider that the deployed backend can reach. A local Ollama address
such as `http://localhost:11434` refers to the backend machine itself,
not a developer's laptop.

------------------------------------------------------------------------

# Testing and Quality Checks

Run the following commands from the repository root.

### Frontend Build

``` bash
npm run build
```

### Frontend Lint

``` bash
npm run lint
```

### Backend Tests

``` bash
npm test --workspace backend
```

### Backend Jest Tests

``` bash
npm run test:jest --workspace backend
```

Some integration tests require external services or explicit environment
configuration. For example, the real Ollama integration test requires a
running Ollama service and the configured model. Unit tests using mocked
providers do not require a live AI service.

------------------------------------------------------------------------

# Security Practices

-   JWT-based authentication for protected API operations.
-   Password hashing using bcryptjs.
-   Group-level authorization for protected resources.
-   Private AWS S3 bucket for uploaded files.
-   Backend-mediated file access.
-   Rate limiting on sensitive operations.
-   Helmet security middleware.
-   CORS configuration for the frontend origin.
-   Backend-only storage of sensitive credentials and AI provider keys.

------------------------------------------------------------------------

# Project Status

StudySphere is developed as a collaborative, multi-module project
integrating productivity, communication, resource management, real-time
collaboration, and AI-powered study assistance.

The availability of individual integrations depends on the environment
variables and external services configured for the running environment.
The repository source code and configuration files are the authoritative
references for the current implementation.

------------------------------------------------------------------------
