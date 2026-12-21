import { useMemo, useState } from "react";
import { Activity, LogIn } from "lucide-react";
import { Card, CardHead, DataTable, Mono, Pill, SearchInput, Select } from "../../components/ui/index.jsx";
import DownloadMenu from "../../components/ui/DownloadMenu.jsx";
import { useActivity, useSignIns } from "../../api/hooks.js";
import { downloadWorkbook } from "../../lib/download.js";
import { gridToSheet } from "../../lib/sheet.js";
import { todayISO } from "../../lib/format.js";

/* Setup → Activity log (V-7.18.2, admin only).

   One row per account: when and from where it last signed in, when it last
   signed out, the screen it
   was last on, and the last change it made — kept by backend app/activity.py
   on every call the app makes. Under it, every sign-in and failed attempt in
   the window, straight off the audit trail. Both go to Excel, a sheet each.

   Times are the office's (IST), whatever the computer's own clock says. */

const TZ = "Asia/Kolkata";
const asDate = (iso) => {
  if (!iso) return null;
  // The audit trail sends naive UTC; the activity endpoint marks it with Z.
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const dayOf = (iso) => asDate(iso)?.toLocaleDateString("en-GB", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }) || "";
const timeOf = (iso) => asDate(iso)?.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase() || "";

function ago(iso) {
  const d = asDate(iso);
  if (!d) return "";
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 5) return "active now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const When = ({ iso, rel }) => (iso
  ? (
    <span className="stack-sm" style={{ gap: 0 }}>
      <span style={{ color: "var(--ink)", whiteSpace: "nowrap" }}>{dayOf(iso)} · {timeOf(iso)}</span>
      {rel && <span style={{ color: "var(--faint)", fontSize: "0.85em" }}>{ago(iso)}</span>}
    </span>
  )
  : <span style={{ color: "var(--faint)" }}>—</span>);

const dash = (v) => v || <span style={{ color: "var(--faint)" }}>—</span>;

const EVENT = {
  "auth.login.ok": ["Signed in", "green"],
  "auth.login.fail": ["Wrong password", "amber"],
  "auth.login.blocked": ["Blocked (locked)", "red"],
  "auth.logout": ["Signed out", ""],
};
const eventLabel = (a) => (EVENT[a] || [a])[0];

const WINDOWS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

export default function ActivityLogPanel() {
  const [days, setDays] = useState("30");
  const [q, setQ] = useState("");
  const actQ = useActivity(Number(days));
  const signQ = useSignIns(Number(days));
  const people = actQ.data?.users || [];
  const events = signQ.data || [];

  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => (needle
    ? people.filter((u) => `${u.name} ${u.email} ${u.last_login_ip || ""} ${u.last_screen || ""}`.toLowerCase().includes(needle))
    : people), [people, needle]);
  const shownEvents = useMemo(() => (needle
    ? events.filter((e) => `${e.actor_email || ""} ${e.ip || ""}`.toLowerCase().includes(needle))
    : events), [events, needle]);
  const span = WINDOWS.find((w) => w.value === days)?.label.toLowerCase() || "";

  const cols = [
    {
      key: "name", w: 210, label: "User", primary: true,
      render: (u) => (
        <span className="stack-sm" style={{ gap: 0 }}>
          <span style={{ color: "var(--ink)", fontWeight: 600 }}>{u.name}</span>
          <span style={{ color: "var(--faint)", fontSize: "0.85em" }}>{u.email}</span>
        </span>
      ),
    },
    {
      key: "role", label: "Role", render: (u) => (
        <span className="row" style={{ gap: 4 }}>
          <Pill tone={u.role === "admin" ? "teal" : ""}>{u.role}</Pill>
          {u.status !== "active" && <Pill tone="amber">{u.status}</Pill>}
        </span>
      ),
    },
    { key: "login", label: "Last sign-in", render: (u) => <When iso={u.last_login} /> },
    { key: "ip", label: "Sign-in IP", render: (u) => (u.last_login_ip ? <Mono>{u.last_login_ip}</Mono> : dash()) },
    { key: "logout", label: "Last sign-out", render: (u) => <When iso={u.last_logout_at} /> },
    { key: "seen", label: "Last active", render: (u) => <When iso={u.last_seen_at} rel /> },
    { key: "screen", label: "Last worked on", render: (u) => dash(u.last_screen) },
    {
      key: "action", label: "Last change", render: (u) => (u.last_action
        ? (
          <span className="stack-sm" style={{ gap: 0 }}>
            <span style={{ color: "var(--ink)" }}>{u.last_action}</span>
            <span style={{ color: "var(--faint)", fontSize: "0.85em" }}>{dayOf(u.last_action_at)} · {timeOf(u.last_action_at)}</span>
          </span>
        )
        : dash()),
    },
    { key: "logins", label: "Sign-ins", align: "r", render: (u) => u.logins || dash() },
    { key: "failed", label: "Failed", align: "r", render: (u) => (u.failed ? <span style={{ color: "var(--amber-ink)", fontWeight: 600 }}>{u.failed}</span> : dash()) },
  ];

  const eventCols = [
    { key: "date", label: "Date", w: 120, primary: true, render: (e) => dayOf(e.at) },
    { key: "time", label: "Time", render: (e) => timeOf(e.at) },
    { key: "who", label: "User", render: (e) => e.actor_email || dash() },
    { key: "what", label: "Event", render: (e) => { const [t, tone] = EVENT[e.action] || [e.action, ""]; return <Pill tone={tone}>{t}</Pill>; } },
    { key: "ip", label: "IP address", render: (e) => (e.ip ? <Mono>{e.ip}</Mono> : dash()) },
  ];

  const download = () => {
    const stamp = `${dayOf(new Date().toISOString())} ${timeOf(new Date().toISOString())} IST`;
    const users = gridToSheet("Users", [
      { h: "Name", key: "name" },
      { h: "Email", key: "email" },
      { h: "Role", key: "role" },
      { h: "Status", key: "status" },
      { h: "Last sign-in date", f: (u) => dayOf(u.last_login) },
      { h: "Last sign-in time (IST)", f: (u) => timeOf(u.last_login) },
      { h: "Sign-in IP address", f: (u) => u.last_login_ip || "" },
      { h: "Last sign-out date", f: (u) => dayOf(u.last_logout_at) },
      { h: "Last sign-out time (IST)", f: (u) => timeOf(u.last_logout_at) },
      { h: "Last active date", f: (u) => dayOf(u.last_seen_at) },
      { h: "Last active time (IST)", f: (u) => timeOf(u.last_seen_at) },
      { h: "Last active IP address", f: (u) => u.last_seen_ip || "" },
      { h: "Last worked on", f: (u) => u.last_screen || "" },
      { h: "Last change", f: (u) => u.last_action || "" },
      { h: "Last change date", f: (u) => dayOf(u.last_action_at) },
      { h: "Last change time (IST)", f: (u) => timeOf(u.last_action_at) },
      { h: `Sign-ins (${span})`, key: "logins", t: "int", v: (u) => u.logins, sum: true },
      { h: `Failed sign-ins (${span})`, key: "failed", t: "int", v: (u) => u.failed, sum: true },
    ], shown, { title: "Activity log — users", subtitle: `${shown.length} user(s) · as on ${stamp}`, footLabel: "Total" });
    const signIns = gridToSheet("Sign-ins & sign-outs", [
      { h: "Date", f: (e) => dayOf(e.at) },
      { h: "Time (IST)", f: (e) => timeOf(e.at) },
      { h: "User", f: (e) => e.actor_email || "" },
      { h: "Event", f: (e) => eventLabel(e.action) },
      { h: "IP address", f: (e) => e.ip || "" },
      { h: "Browser", f: (e) => e.user_agent || "" },
    ], shownEvents, { title: "Activity log — sign-ins & sign-outs", subtitle: `${shownEvents.length} event(s) · ${span} · as on ${stamp}` });
    return downloadWorkbook(`Activity_log_${todayISO()}`, [users, signIns]);
  };

  return (
    <div className="stack">
      <Card>
        <CardHead icon={Activity} title="Activity log"
          hint="Each user's last sign-in (date, time and IP address) and sign-out, the screen they last worked on and the last change they made. Times are IST.">
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Search name, email, IP…" style={{ width: 220 }} />
            <Select className="tab-filter" value={days} onChange={(e) => setDays(e.target.value)} aria-label="Period">
              {WINDOWS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            </Select>
            <DownloadMenu name="activity log" disabled={!shown.length && !shownEvents.length} onExcel={download} />
          </>
        </CardHead>
        <DataTable serial columns={cols} rows={shown} rowKey={(u) => u.id} freeze={1} maxHeight={560}
          loading={actQ.data === undefined && actQ.isLoading} error={actQ.data === undefined ? actQ.error : null}
          onRetry={actQ.refetch} empty={needle ? "No user matches the search." : "No users yet."} />
      </Card>

      <Card>
        <CardHead icon={LogIn} title={`Sign-ins & sign-outs · ${shownEvents.length}`}
          hint={`Every sign-in, failed attempt and sign-out, ${span}, newest first. A session that ends at midnight is not a sign-out.`} />
        <DataTable columns={eventCols} rows={shownEvents} rowKey={(e) => e.id} paginate pageSize={25}
          loading={signQ.data === undefined && signQ.isLoading} error={signQ.data === undefined ? signQ.error : null}
          onRetry={signQ.refetch} empty="No sign-ins or sign-outs in this period." />
      </Card>
    </div>
  );
}
