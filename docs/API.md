# StudySphere API Contract

## Response format

Success responses use `{ success: true, message, data }`.
Error responses use `{ success: false, message }`.

## HTTP status codes

| Status | Meaning |
| --- | --- |
| 200 | Success |
| 201 | Created |
| 400 | Bad Request |
| 401 | Not Authenticated |
| 403 | Not Authorized |
| 404 | Not Found |
| 409 | Conflict |
| 413 | Content Too Large |
| 415 | Unsupported Media Type |
| 500 | Server Error |

`401` means the caller is not authenticated. `403` means the authenticated caller lacks permission.

## Foundation endpoint

`GET /api/health` returns the server status.

## Identity and profiles

- `POST /api/auth/register` creates an account and returns a JWT.
- `POST /api/auth/login` verifies the password and returns a JWT.
- `GET /api/users/profile` returns the authenticated user's profile.
- `PUT /api/users/profile` updates the authenticated user's profile.

Send protected requests with `Authorization: Bearer <token>`.

## Study groups and memberships

All group routes require authentication.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/groups` | Any authenticated user | Create a group; creator becomes leader |
| `GET` | `/api/groups` | Any authenticated user | List groups with member counts and joined state |
| `GET` | `/api/groups/me` | Any authenticated user | List the caller's active groups |
| `GET` | `/api/groups/:id` | Active members | Get a group, the caller's role, and active members |
| `GET` | `/api/groups/:id/members` | Active members | List active members |
| `PUT` | `/api/groups/:id` | Active group leader | Update name, description, subjects, or cover image |
| `DELETE` | `/api/groups/:id` | Active group leader | Delete a group and its memberships |
| `POST` | `/api/groups/:id/join` | Any authenticated user | Join a group; `/api/groups/join` with `{ "groupId": "..." }` is also supported |
| `POST` | `/api/groups/:id/leave` | Active member | Leave a group; `/api/groups/leave` with `{ "groupId": "..." }` is also supported |
| `POST` | `/api/groups/:id/invitations` | Active group leader | Invite an existing account by email |
| `GET` | `/api/groups/invitations` | Any authenticated user | List the caller's pending invitations |
| `POST` | `/api/groups/:id/invitations/accept` | Invitee | Accept a pending invitation |
| `POST` | `/api/groups/:id/invitations/decline` | Invitee | Decline a pending invitation |
| `DELETE` | `/api/groups/:id/members/:userId` | Active group leader | Remove a member or pending invitee |

Invitations are represented by pending memberships. Invitees must have a registered account and accept before becoming an active member. Leaders cannot leave or be removed when they are the group's only active leader.

## Productivity, Focus & Calendar (Member 3)

Detailed specification for Focus Rooms, persistent timers, 365-day heatmaps, Calendar events with mood emojis, and peer direct messaging is documented in [PRODUCTIVITY.md](./PRODUCTIVITY.md).

- `/api/focus/sessions` (POST, GET): Record and inspect completed focus sessions.
- `/api/focus/stats` (GET): Daily streak, total minutes, and activity summary.
- `/api/focus/timer` (POST, GET, DELETE): Persist and synchronize running focus timers across refreshes.
- `/api/focus/report` (GET): Aggregate productivity metrics and 365-day heatmap history.
- `/api/analytics/personal` (GET): Personal focus, current task progress, subject task progress, and learning streaks.
- `/api/analytics/group/:groupId` (GET): Group focus and task progress across active members only.
- `/api/analytics/subjects` (GET): Subject task progress and focus time; optional `groupId` scopes to an active member's group.
- `/api/analytics/weekly` (GET): Daily focus and completed-task trends for a week; optional `weekStart` and `groupId`.
- `/api/calendar/events` (GET, POST, PATCH, DELETE): Manage persistent calendar events with custom emoji tags.
- `/api/private-chat/requests` (POST, GET): Real-time peer connection invites in focus rooms.
- `/api/private-chat/dm/:peerId/messages` (GET, POST): Direct messaging between study peers.

Analytics endpoints accept `range=7d|30d|90d|all` (default `7d`) where applicable. All calendar boundaries and date-only inputs use UTC. `7d`, `30d`, and `90d` include that many calendar dates, beginning at 00:00 UTC on the first date and ending at request time (exclusive); `all` has no lower bound and still ends at request time. Focus sessions are filtered by `startTime`, and each session's full duration is attributed to its UTC start date. A session crossing midnight or a reporting boundary is not split: its full duration is assigned to the start date, and a session starting before a range is outside that range.

Weekly analytics accepts any valid `weekStart` date and selects its Monday 00:00 UTC through the next Monday (exclusive). It returns all seven dates, including dates without activity. Focus and completion totals are capped at request time; the current partial week's averages divide by elapsed calendar days only. Weekly task completion uses `Task.completedAt` and never uses `updatedAt`; tasks without a completion date are omitted.

Focus totals include `FOCUS` sessions with `COMPLETED` or `INTERRUPTED` status; interrupted durations count as partial study time. `ABANDONED` sessions and break sessions are excluded. Learning streaks and `activeStudyDays` count only dates with positive focus duration. Focus durations are stored in seconds and returned in hours.

Task status fields are current snapshots, not historical status: `pending` means `TODO`, `inReview` means `REVIEW`, and `inProgress` means `IN_PROGRESS`. `total` includes tasks in every status, and `completionPercentage` is `completed / total`, so in-review tasks count toward the denominator but not the completed count. Personal task totals (`total`, `completed`, `pending`, `inReview`, `inProgress`, and `completionPercentage`) retain the legacy scope: tasks in the caller's currently active groups that are assigned to them, plus unassigned tasks they created. The nested `assigned` object uses only tasks whose `assignedTo` is the caller and reports the same status fields and assignment-based `completionPercentage`. `completedByUser` is a separate count of currently completed tasks in those active groups whose `completedBy` is the caller, regardless of assignee; it is not added to the assigned counts. A task is counted once in each applicable category.

Group task totals, subject progress, and weekly completions use the same active-member eligibility rule. A task is eligible if it is assigned to an active group member, or if it is unassigned and was created by an active group member. The assigned-task branch does not depend on the creator's current membership. Tasks assigned only to pending, blocked, or inactive members, and unassigned tasks created only by those members, are excluded. Matching either branch includes a task only once.

For each group member, `assigned` is the count of eligible tasks assigned to them; `completedAssigned`, `pendingAssigned`, `inReviewAssigned`, and `inProgressAssigned` are current-status counts within those assignments. Member `completionPercentage` is `completedAssigned / assigned`. `completedByMember` separately counts eligible completed tasks whose `completedBy` is that member, so it can include a task assigned to someone else. Group task status and subject counts are current snapshots and are not restricted by the focus date range.

Subject analytics groups only stored `Task.subject` and `FocusSession.subject` values. Missing or blank subjects appear in `unassignedSubject`; no subject is inferred. Subject task counts use the same personal or active-group task scope described above. Response focus-hour values are rounded to two decimal places; task completion percentages are rounded to two decimal places.

## Collaborative documents

Notes are available to active group members through `GET /api/groups/:groupId/notes` and `GET /api/notes/:noteId`. `PUT /api/notes/:noteId` saves note content and its Yjs state; the server merges concurrent Yjs states before saving.

Resource Locker editing is available for `.txt`, `.md`, and `.markdown` files:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/files/:id/document?groupId=:groupId` | Load editable text and the current Yjs state |
| `PUT` | `/api/files/:id/document?groupId=:groupId` | Merge and autosave a Yjs state as the resource file's new contents |

These endpoints require an authenticated active group member with view access to the file. Other file types remain preview/download-only; editable documents are limited to 1 MiB.

Authenticated Socket.IO collaborators use `note:join`, `note:change`, and the `note:awareness*` events for notes, and `resource-doc:join`, `resource-doc:update`, and the `resource-doc:awareness*` events for resource files. Awareness carries TipTap cursor and selection state; updates are synchronized only within the authorized document room, and stale states are removed when a collaborator leaves.

## Local setup and seed data

Copy `backend/.env.example` to `backend/.env`, then set `MONGO_URI` to a valid MongoDB connection string and `JWT_SECRET` to a private random secret. For MongoDB Atlas, create a database user, allow the development machine's IP in Network Access, and URL-encode special characters in the password portion of the URI. Do not place real credentials in `.env.example` or commit `.env`.

Run `npm run seed --workspace backend` to create or update the demo accounts (`leader@test.com`, `student1@test.com`, and `student2@test.com`, each with password `password123`) and their Machine Learning group. Seeding is idempotent and does not delete unrelated database records.

The backend integration workflow uses a dedicated local test database and drops only that generated database when finished. In PowerShell, run:

```powershell
$env:MEMBER1_TEST_MONGO_URI = "mongodb://127.0.0.1:27017"
npm test --workspace backend
Remove-Item Env:MEMBER1_TEST_MONGO_URI
```
