
# PAIR--PROGRAMMING WEB APPLICATION
 
Build a simplified real-time pair-programming web application. Multiple users should be able to join the same room, edit code at the same time, and see each other’s changes instantly. The system also provide an AI-style autocomplete suggestions.

## Demo

Link to demo

https://pair-programmer-lake.vercel.app/

### UI Preview: Landing Page

Below is a screenshot of the application's landing page.

![Pair Programming](/frontend/public/front-page.png)

## Tech Stack

**Frontend:** React, TypeScript, Redux Toolkit

 **Backend:** Python, FastAPI, WebSockets


## Run Locally

You need Python 3.12, Node.js 24 and a PostgreSQL database.

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env              # then put your own database address in .env
uvicorn app.main:app --reload     # runs on http://localhost:8000
```

Two more settings are optional. Both have working defaults.

| Setting | What it does | Default |
| :--- | :--- | :--- |
| `ROOMS_PER_HOUR` | New rooms per hour from one internet address | `60` |
| `ALLOWED_ORIGINS` | Websites that may use the server, separated by commas. This replaces the default list, so include every address you need. | The live site and `localhost:3000` |

The limit needs the `CF-Connecting-IP` header, which Cloudflare sets in front of Render. Without it, as on your own computer, rooms are not limited.

### Frontend

```bash
cd frontend
npm ci
cp .env.example .env              # the address of the backend
npm start                         # runs on http://localhost:3000
```

### Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest
```

```bash
cd frontend
npm test -- --watchAll=false
```

## Project Structure
```
backend/
│── app/
│   ├── main.py                
│   ├── core/                  
│   │   ├── config.py          
│   │   └── database.py        
│   ├── models/
│   │   └── room.py            
│   ├── schemas/
│   │   └── schemas.py         
│   ├── services/
│   │   ├── rate_limit.py      
│   │   ├── room_service.py    
│   │   └── websocket_manager.py 
│   ├── routers/
│   │   ├── rooms.py           
│   │   ├── autocomplete.py    
│   │   └── websockets.py      
│   └── utils/
│       └── constants.py      
│── tests/
│── requirements.txt
│── requirements-dev.txt
│── .env.example
```

## 3. Architecture Overview
* FastAPI Backend
    - Provides REST APIs for room creation (the server makes a unique ID and a secret key for each room) and autocomplete.
    - Provides WebSocket endpoints for real-time communication.
* Postgres
   - Stores room state (users, last saved code).
   - Stores room id (unique),list of users, lastly  saved code user name, room limit,created time, last updated tim
   - Stores the SHA-256 hash of each room's key in a second table, `room_keys`. The key itself is never stored.
* WebSocket
    - Tracks active connections.
    - Merges everyone's edits and passes them on to the others in the room.
    - Manages typing indicators and user presence.
### 3.1. WebSocket ↔ DB Sync Logic

| Action | In-Memory | Database |
| :--- | :--- | :--- |
| **User types** | Code stored in manager | Autosaved every 5 seconds |
| **User disconnects** | Manager removes user | Saves unsaved code & marks user offline |
| **New user joins** (only after the room key is accepted) | Latest in-memory code is served | Falls back to DB if needed |

This ensures:
   - Ultra-fast collaboration
   - DB persistence on disconnect
   - Consistency even after server restart


## 4. Design Choices

### 1.1. Backend Framework
* **Choice:** FastAPI
* High performance asynchronous support (important for WebSockets and real-time updates).
* Easy integration with dependency injection (e.g., database sessions via `Depends(get_db)`).

### 1.2. Database
* **Choice:** PostgreSQL (SQLAlchemy ORM) with JSON fields for dynamic user lists (`MutableList.as_mutable(JSON)`).
* Persistent storage of room information (**`rooms` and `room_keys` tables**) ensures users and code are not lost if the server restarts.
* JSON columns allow flexible storage of users and their online status.
* Using **SQLAlchemy** with `SessionLocal` provides transaction management and automatic rollback in case of errors.

### 1.3. WebSocket Design
* Real-time communication using WebSockets allows immediate sync of code edits between users.
* **Manager maintains:**
    * Active connections per room.
    * Typing status per user.
    * In-memory latest code for faster initial load when a new user joins.
    * Locks (`asyncio.Lock`) per room ensure thread-safe updates of active connections and code broadcast.

### 1.4. Code Syncing & In-Memory Storage
* Reduces unnecessary database reads.
* Ensures that a newly connected user receives the most recent code instantly using in-memory code for the current room.

### 1.5. Room Management Endpoints
* `POST /rooms` → Create room. Returns the room ID and its key; the key is returned only here.
* `GET /rooms/{room_id}` → Join room, mark users online.
* `PATCH /rooms/{room_id}/limit` → Adjust room limits dynamically.
* `POST /rooms/save` → Save code to DB.
* `WS /ws/{room_id}/{username}` → Live editing. The first message is `{"type":"JOIN","key":"<key>"}`; the server then sends the current code. The website adds `?refusals=1&sync=1`: it wants the reason when it is refused, and exchanges only edits (see 1.8).

Join, limit and save take the room key in the `X-Room-Key` header. A wrong or missing key gets the same answer as a room that does not exist: HTTP 404, or WebSocket close code 4404.

Rooms created before keys were added have none. They stay unprotected and open by their ID alone. A lost invite link cannot be recovered.

### 1.6. Autocomplete Design
* Static, rule-based suggestion system using: `PYTHON_KEYWORDS`, `PYTHON_BUILTINS`, `PYTHON_METHODS`, `PYTHON_MODULES`.
* Uses regex matching for prefix-based suggestions.

### 1.7. Service Layer
* Centralizes user and room-related logic (e.g., user joining room ,marking offline, sending user list , broadcast typing,code,remove dead socketsd).
* Promotes separation of concerns: WebSocket endpoint only handles communication, while services and managers handle DB operations and business logic.

### 1.8. Typing at the Same Time
* Each open room has one shared text ([Yjs](https://github.com/yjs/yjs) in the browser, `pycrdt` on the server). Pages send only what changed. The edits give the same text in whatever order they arrive, so nobody overwrites anyone.
* The server sends the whole text as `SYNC` on entering and after a dropped connection. Until then the editor is read-only. Edits travel as `EDIT`.
* Undo takes back only your own edits.
* The database stores plain text. After a server restart the shared text is made anew from it.
* Pages that connect without `sync=1` (opened before this was added) still send the whole text, and can still overwrite others until they are reloaded.

## 6. Endpoints

### Room Creation
* **Method:** `POST`
* **URL:** `http://localhost:8000/rooms?username=John&limit=5`
* **Response:** `{"roomId": "...", "users": [...], "limit": 5, "key": "..."}`

### Join Existing Room
* **Method:** `GET`
* **URL:** `http://localhost:8000/rooms/3f9c2a7b1d4e8f60?username=Senjeev`
* **Header:** `X-Room-Key: <key>` (not needed for old rooms)

### Autocomplete
* **Method:** `POST`
* **URL:** `http://localhost:8000/autocomplete/`
* **Payload:**
  ```json
  {
    "code": "de",
    "cursorPosition": 2,
    "language": "python"
  }
  ```


## 7. LIMITATIONS:

| Area | Current Behaviour | Limitation / Why |
| :--- | :--- | :--- |
| Real-Time Sync | Edits from everyone are merged; lines light up in the colour of whoever changed them | **No live cursors:** cannot see exact cursor positions of other users |
| Persistence | Two tables: room code and users, and key hashes | **Scalability issue:** difficult to track data if multiple customers/rooms grow; no table-level separation |
| Code History | Only the latest code is saved, every 5 seconds and when someone leaves | **No detailed log/history:** cannot track edits per user or recover intermediate changes |
| Same Spot | Text typed by two people in the very same place is kept, one after the other | **No locking:** the result may need tidying up by hand |
| Authentication | Username passed via URL | **No login/JWT/Auth:** a room needs its invite link, but names can still be faked |
| Scaling | Single-instance in-memory manager | **Cannot horizontally scale:** needs Redis or similar for multi-instance support |
| Autocomplete | Regex-based word suggestions | **Not AI-powered:** lacks context-aware suggestions |
| IDE/Editor | Monaco with Python syntax colours | **Python only:** no linting, formatting or running of code |



## 8. Improvements in Future

### 1. Secure Authentication & Authorization
* **Add JWT login and role-based access:**
    * **Admin:** Manage rooms, users.
    * **User:** Edit/join rooms.
* Prevents URL spoofing and unauthorized edits.

### 2. Cursor-Level Collaboration & Editor Improvements
* Extend current typing indicator to **live cursors** per user.
* Highlight who is typing where in the code editor.
* Improvise the current **Monaco Editor** or replace it with **CodeMirror** / **ACE Editor**.
* **Features:**
    * Syntax highlighting for multiple languages.
    * Code linting and formatting.
    * Auto-completion with AI or language server support.

### 3. DB Architecture & Multi-Tenant Support
* Split single table into multiple tables or schemas per customer/room.
* Use relational links between users, rooms, and code history for better tracking.
* Easier to manage large-scale data and maintain audit logs.
* Integrate with code history and multi-user edits.

### 4. Advanced Autocomplete
* Replace current API with context-aware, **AI-driven suggestions**.
* Supports multiple programming languages and smart code snippets.

## 9. Frontend Features

### 9.1. Pages
| Address | What it shows |
| :--- | :--- |
| `/` | Landing page with a two-screen demo you can type in |
| `/start` | One form to create a room or join with a link |
| `/rooms/<id>#key=<key>` | Asks for a name, then opens the room |

### 9.2. Creating and joining
* A name needs at least 3 characters to create a room or join from `/start`. The invite page also accepts shorter names, so people who already have one can come back.
* A room has 1 to 10 seats. Seats can be added later, but not taken away.
* Who leaves can come back under the same name. If the room is full and someone new wants in, the person who has been gone longest gives up the seat, but not in the first two minutes after leaving.
* A name has at most 50 characters.
* A full room, a name that is in use and a link that isn't valid each get their own message.
* The key stays in the part of the address after `#`, which browsers do not send to a server.

### 9.3. The room
* **People:** each person has a colour, the same on every screen. The panel shows who is here, who is typing and which line they changed last.
* **Changes:** lines light up in the colour of the person who just changed them, with their name. Your cursor stays where it is.
* **Connection:** if the connection drops, typing is paused and the room reconnects by itself.
* **Saving:** happens every 5 seconds. **Save now** or Ctrl+S saves at once.
* **Phones:** tabs at the bottom, and a row of symbols above the keyboard.
* **Theme:** follows the device until you choose light or dark.
