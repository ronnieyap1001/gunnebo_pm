# Gunnebo PM

A web app for running Gunnebo Entrance Control projects from enquiry to close-out. Each project's lifecycle is an
interactive flow chart: every box is a milestone, coloured by its state, and you update it by clicking.

- **Where it runs:** on Vercel, at your own web address. You sign in with a password.
- **Where the data lives:** in your Notion workspace, inside a page called **Gunnebo PM**. You can browse it in Notion,
  but make changes in the app so the history and colours stay correct.
- **Where the code lives:** this GitHub repository. Every change merged into `main` goes live automatically.

---

## One-time setup (about 15 minutes)

You only do this once. Nothing here needs a terminal.

### 1. Notion: create the connection

1. Open <https://www.notion.so/profile/integrations> and click **New integration**.
2. Name it **Gunnebo PM app**, pick your workspace (**Ron Yap's Notion**) and keep the type **Internal**.
3. Click **Save**, then on the next screen click **Show** next to **Internal Integration Secret** and copy it.
   Keep it somewhere safe for step 2. It starts with `ntn_`.
4. The two pages the app needs are already in your Notion, inside the page **Gunnebo**:
   - **Gunnebo PM** (your real data)
   - **Gunnebo PM (Preview)** (test data for preview versions while the app is being built)
5. Open each of those two pages, click **•••** at the top right, then **Connections**, then add **Gunnebo PM app**.
   Connect only these two pages, not **Gunnebo** itself, so the app can't see anything else.

> Your workspace must have only one member (you), or be on a paid Notion plan. Notion limits free workspaces with
> several members to 1,000 blocks created by apps, which this app would use up after about ten projects.

### 2. Vercel: put the app online

1. Sign in at <https://vercel.com> with your GitHub account.
2. Click **Add New…**, then **Project**, find **gunnebo_pm** and click **Import**.
   If it isn't listed, click **Configure GitHub App** and give Vercel access to the repository.
3. Open **Environment Variables** on the import screen and add these two. Tick all environments (Production,
   Preview and Development):

   | Name | Value |
   |---|---|
   | `NOTION_TOKEN` | the secret you copied in step 1 |
   | `APP_PASSWORD` | the password you will sign in with: at least 16 characters. Let a password manager generate it (for example five random words). Don't make one up yourself: "Gunnebo Kunshan 2026" is easy to guess |

4. Click **Deploy** and wait about two minutes.
5. **Lock the front door (do this, it's free):** in the project, open **Settings**, then **Deployment Protection**.
   Turn on **Vercel Authentication**, choose **All Deployments** and click **Save**. Now only someone signed in to
   your Vercel account can even see the app's sign-in page.
6. **Limit password guessing (free):** in the project, open **Firewall**, click **Configure**, then **+ New Rule**.
   - Name: `Sign-in limit`
   - If **Request Path** **Equals** `/login` **and** **Method** **Equals** `POST`
   - Then **Rate Limit**: **Fixed Window**, time window **10 mins**, request limit **10**, key **IP**, action
     **Default (429)**
   - Click **Save Rule**, then **Review Changes** and **Publish**.

`NOTION_PARENT_PAGE_ID` is not needed. Add it only if Setup says several Notion pages are called "Gunnebo PM": paste
the link of the right page and tick **Production** only. Preview versions always use **Gunnebo PM (Preview)**.

### 3. First visit

1. Open the address Vercel shows (for example `https://gunnebo-pm.vercel.app`) and sign in with your password.
2. The **Setup** page opens. Click **Create databases**, then **Load the 64 milestones**. Each takes under a minute.
3. You land on the Portfolio. Create your first project from **Projects**.

---

## Everyday use

| I want to… | Go to |
|---|---|
| See all active projects at a glance | **Portfolio** (coloured grid, plus "My open items") |
| Plan tasks for many projects on one schedule | **Gantt** (see below) |
| Work on one project | **Projects**, then click the project. Click a box to set its value, add a note, a link or a file |
| See a project as a table | On the project page, choose **List** |
| Write the project charter (optional) | On the project page, choose **Charter** (see below) |
| Change the master list of milestones or their choices | **Milestone Library** |
| Change the standard flow (arrows, branches) | **Template Flow** |
| Bring template changes into a project | On the project, **⋯ → Sync from template**, or **Template Flow → Sync all projects** |
| Restore something you deleted | **Archive** (deleted Gantt tasks are under **Gantt tasks**) |
| Export a project to Excel | On the project, **⋯ → Export to Excel** |
| Export the Gantt to Excel | **Gantt → Excel** (the projects on screen, with all their tasks) |

Colours: grey = not started, blue = in progress, amber = waiting on others, red = blocked, green = done,
faded and dashed = not applicable.

Press **?** anywhere to see keyboard shortcuts. **Ctrl+K** (or **⌘K** on a Mac) opens quick search.

## The Project Charter

The charter is an optional first milestone, before *Enquiry / RFQ received*. To add it, open **Template Flow** and
click **Add Project Charter**, then **Sync all projects** to give it to the projects you already have. New projects
start with it.

On the project page, **Charter** shows one form: project, purpose, scope, key milestones, budget, risks, people and
approval. The project details and the milestone dates in it are the same data as in **Edit details** and in the flow,
so nothing is typed twice. The other fields (23 of them) exist only in the charter. Every change saves by itself.

- **Not compulsory:** while nobody starts it, it doesn't count in the progress and never holds up the milestones after
  it. For a project that needs no charter, leave it empty or pick **Not required**.
- **Change the fields:** in **Settings → Milestone Library → Project fields**, add, rename or archive fields.
  **Filled in under** decides whether a field is in Project details or under a heading of the charter. In a project
  without a charter, such a field stays in **Edit details**.
- **Send it to someone:** **⋯ → Export to Excel** has a **Project Charter** sheet.
- **Other optional milestones:** every milestone has an **Optional** switch in the Milestone Library and in Template
  Flow. Projects get the change when you Sync them.

## The Gantt

**Gantt** in the sidebar (or **G** then **G**) shows every project on one schedule, like MS Project or P6: each
project is a band with its tasks under it, numbered by WBS (1, 1.1, 1.1.1…). The sheet on the left has the columns
WBS, Issue type, Task type, Item, Progress, Start, Target date, Action by, Percent, Status, Closing note, Note,
Baseline revision, Version, Close date, Date added, Last modified and Project (**View** shows or hides them; drag a column edge to resize it). The chart on the
right shows a bar from Start to Target date, filled to the percent done and coloured by status. A task with
subtasks is a summary: its dates and percent come from its subtasks. A task of type **Milestone** is a diamond.

Issue types suggested: Issue, Risk, Milestone, Change request, Decision, Info and Event, then **Task** below a
divider (you can still type any other type). **Baseline revision** and **Version** are free text (e.g. "Rev B",
"v2").

Adding tasks:

- **+ Add task** at the end of a project, or **+** on the project's band: type the item and press **Enter**. The
  next new task opens right below, so you can type a list.
- **+** under any bar (hover the bar): a subtask under that task. It starts with its parent's dates.
- Drag across the dates in a project's **Add task** row on the chart: a new task with those dates.
- Select a row and press **Insert** (a task below it), or right-click a row for **Insert task below** or
  **Add subtask**.

Changing tasks: click a cell and type, or press **Enter** or **F2**. Drag a bar to move it, or its ends to change
the start or target date. **Alt+Shift+→ / ←** indents or outdents (makes it a subtask or not), **Alt+Shift+↑ / ↓**
moves it. Setting the percent to 100 closes the task; closing it sets the close date. **Delete** deletes the task
and its subtasks (Undo for a few seconds; after that, **Archive → Gantt tasks** brings it back). Double-click a
bar, or click **Details**, for the full task with its history.

Use the filters (projects, project status, status, action by, overdue, search) to focus; the zoom buttons switch
between days, weeks, months and quarters. Your columns, zoom and filters are remembered in this browser. On a
project page, **⋯ → Open in Gantt** shows only that project.

Tasks live in the Notion database **Tasks**; every change is recorded in History.

## Tasks

**Tasks** in the sidebar (or **G** then **K**) lists every task (issue type **Task**) of every project. It has two
views, switched at the top: **Grid** (the default) and **Board**.

**Grid** works like Microsoft Planner's grid: one plain, numbered table of every task in the order it was added, with
Task name, Start, Finish (the day it was completed), Bucket (the project), Priority, Task type, Category, Assigned to
and Due.
Click a cell to change it in place (Enter saves, Esc cancels); Priority (Urgent, Important, Medium, Low; unset counts
as Medium) and Task type open a short menu. The circle completes a task (it stays in the list, struck through),
**Open** (on hover) shows all of it, and **Add new task** at the bottom adds one. For a task with subtasks, Start and
Due come from the subtasks, as on the Gantt, and can't be typed.

**Quick entry** works like Todoist: type everything in the task's name, and what is recognised fills in the other
fields and leaves the name. `Review the API tomorrow 3pm p1 #C0822/Civil @email follow up` becomes the task "Review the
API": due tomorrow at 15:00, Urgent, bucket C0822, section Civil, category email, type Follow up.

| Type | It sets |
|---|---|
| `p1` `p2` `p3` `p4` | Priority: Urgent, Important, Medium, Low (Medium when nothing is typed) |
| `#project` | Bucket, by the project's code or name; capitals don't matter. A # that names no project stays in the name |
| `#project/section` | Bucket and **Section** |
| `@category` | **Category** |
| `follow up`, `info` | Task type (**To do** when nothing is typed) |
| `today`, `tomorrow`, `next week` (7 days from today), `fri`, `15 Jan`, `15/1`, `in 3 days`, `今天`, `明天`, `下周五`, `1月15日`, `3天后` | Due date |
| `3pm`, `15:00`, `tomorrow 9am`, `下午3点` | Due time (today, or tomorrow when the time has passed) |
| `from Monday`, `3 Jan to 5 Jan`, `从周一到周五` | Start (and due) date |

- What is recognised is highlighted while you type and listed under the box. Click it there to keep it as plain text
  (e.g. "Follow up with SITA").
- After **#** and **@** a list shows the projects, sections and categories in use: arrows, then **Enter** or **Tab**.
- It works wherever a task's name is typed on this page: **Add new task** (or press **Q**), a card on the Board, and
  when you rename a task (only what you add to the name is read).
- A new task starts with an empty Start, 0 %, Not started.

**Filter and sort** work on every field, as in Notion, in both views:

- **Filter** adds a filter: pick a field, a condition (is, contains, is before, is between, is within this week, is
  empty…) and a value. A filter without a value filters nothing. With two or more, choose **Match all** or **Match
  any**. Dates such as "Today" move along by themselves. Bucket, Task type and Assigned to are always on the bar.
- **Sort** takes one or more fields; drag them to change which one counts first. Tasks without a value come last.
- In the Grid, click a **column name** to sort by it, filter it or hide it.
- A task added while filters are on gets their values (e.g. Assigned to: Alex), so it shows in the list.
- Filters, sorts and columns are remembered in this browser. **Reset** clears them.

**Postpone** puts the due date off and counts it. The button is in the Due cell (hover the row) and on the task's
card: pick how long or another date, and a reason if you like. A late task is postponed from today. The number of times
shows beside the due date (**2×**) and in the column **Postponed** (see **Columns**); the card lists each one with its
old and new date, reason and time. Typing over the due date is a correction: the card lists it, but it isn't counted.

**Record progress**: on the task's card, type under **Latest progress** and click **Record progress** or press **Ctrl +
Enter**. Every entry stays in the log below the box with its date and time; the newest one is the task's Progress
everywhere else. If an entry can't be saved, its text comes back into the box. Progress typed in the Grid or on the
Gantt is added to the same log.

**Board** works like Microsoft Planner: one card per task, in columns. **Group by** switches the columns between
Progress (Not started, In progress, On hold, Completed), Task type (**To do**, **Follow up**, **Action**, **Info**), Assigned to
and Project.

- Drag a card to another column to change its progress, type or person (by project, cards stay put).
- Tick the circle on a card to complete it. Completed tasks fold away under each column.
- **+ Add task** at the top of a column: type the task (quick entry works here too), pick the project, press **Enter**.
- Click a card for its details: name, section, category, type, assigned to, progress, start and due dates, due time,
  postponements, the progress log, percent done, notes.
- The search looks in names, notes and projects; **Late** shows only late tasks.

The cards are the same tasks as on the Gantt, so a change on one shows on the other.

## Backups

- **Settings → Download full backup** saves everything (all projects, milestones and history) as one file on your
  computer. Do this weekly. The sidebar reminds you after seven days.
- Notion also keeps its own copy: in Notion, **Settings → General → Export all workspace content**.
- Files you attach are stored in Notion. Keep important documents in SharePoint as well and add them as links.

## Starting again

- **Settings → Reset template to seed** puts the Milestone Library and Template Flow back to the original 64
  milestones. Your projects are kept.
- **Settings → Start over** moves all the app's Notion databases to Notion's trash (recoverable there for 30 days)
  and runs Setup again. You must type RESET to confirm.

## Limits to know

- **Files:** up to 4 MB each. For bigger drawings or Outlook messages, paste a SharePoint or OneDrive link instead.
- **Speed:** Notion answers in a fraction of a second per request, and allows about three requests a second.
  Everyday clicks feel instant. Creating a project copies 64 milestones and takes about 20–30 seconds.
- **History** is fingerprinted. **Settings → Verify history** shows if a history row was changed directly in Notion.
- **Vercel plan:** Vercel's free Hobby plan is meant for personal, non-commercial use. For work use Vercel expects
  the Pro plan. The app works the same on both.
- **Company policy:** check that Gunnebo allows customer project data in your Notion workspace and on Vercel.
- **One password:** everyone who uses the app shares one password, and History records changes as "Me".
  Personal Microsoft sign-in is planned for Phase 2.
- **Very long texts:** a milestone can hold up to 50,000 characters. When a very long text is replaced, History
  keeps only the first 2,000 characters of the old version.
- **Sign out everywhere after Start over:** **Start over** resets the app's settings, so a session that was signed
  out with **Sign out everywhere** before it could work again. If you used Sign out everywhere because of a lost
  device, change `APP_PASSWORD` instead, which always signs everyone out.

## If something goes wrong

| You see | Do this |
|---|---|
| "Gunnebo PM needs one more setting" | Add the missing variable in Vercel (Settings → Environment Variables), then **Deployments → ⋯ → Redeploy** |
| Setup says the Notion page isn't connected | In Notion, open **Gunnebo PM**, **••• → Connections**, add **Gunnebo PM app**, then click **Check again** |
| "Notion is busy" or "Notion may be busy" | Wait a minute and click **Try again**. Long jobs resume by themselves |
| The app opens on Setup after an update, with **Repair databases** | Click **Repair databases**. Updates that add a database or a column (such as a task's **Category**) need this once; your data is kept |
| "Too many wrong passwords" | Wait 15 minutes, then sign in again |
| You forgot the password | Change `APP_PASSWORD` in Vercel and redeploy |
| You lost a laptop or phone that was signed in | **Settings → Sign out everywhere**. To be completely sure, also change `APP_PASSWORD` and redeploy |
| You think someone else has your password | Change `APP_PASSWORD`, then in Notion regenerate the integration secret and update `NOTION_TOKEN`. Redeploy |

---

## For developers

```bash
npm install
npm run dev        # http://localhost:3000, uses a local fake Notion (data/fake-notion.json) unless NOTION_TOKEN is set
npm test           # unit tests
npm run typecheck
npm run test:e2e   # Playwright end-to-end tests against the fake Notion
```

Local development needs `APP_PASSWORD` in `.env.local` (16+ characters). Design documents are in `docs/`:
`BRIEF.md` (requirements), `ONLINE-ARCHITECTURE.md` (Notion + Vercel), `DESIGN.md` (domain logic), `SERVICES.md`, `UI.md`.
