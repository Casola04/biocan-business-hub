import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays, addMonths, endOfMonth, endOfWeek, format, isSameDay, isSameMonth,
  isToday, startOfMonth, startOfWeek, subMonths,
} from "date-fns";
import { AppLayout } from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import {
  CalendarDays, ChevronLeft, ChevronRight, Clock, Pencil, Phone, Plus, StickyNote, Trash2, UserRound, Check,
} from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/calendar")({ component: CalendarPage });

type Kind = "client" | "meeting" | "pickup" | "delivery" | "personal" | "other";
type Appointment = {
  id: string;
  starts_at: string;
  duration_minutes: number;
  kind: Kind;
  title: string | null;
  client_id: string | null;
  client_name: string | null;
  notes: string | null;
  status: "scheduled" | "done" | "cancelled";
};
type ClientLite = { id: string; name: string; phone: string | null };

type FormState = {
  id: string | null;
  kind: Kind;
  title: string;
  client_id: string | null;
  client_name: string;
  date: string;
  time: string;
  duration: string;
  status: Appointment["status"];
  notes: string;
};

const DURATIONS = ["15", "30", "45", "60", "90", "120"];
const STATUS_LABEL: Record<Appointment["status"], string> = { scheduled: "Scheduled", done: "Completed", cancelled: "Cancelled" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KINDS: { value: Kind; label: string; chip: string; dot: string }[] = [
  { value: "client", label: "Client visit", chip: "bg-[#f4ead8] text-[#6f531f]", dot: "bg-[#b0894f]" },
  { value: "meeting", label: "Business meeting", chip: "bg-[#2c2823] text-[#f4ede2]", dot: "bg-[#2c2823]" },
  { value: "pickup", label: "Order pickup", chip: "bg-[#e6efe6] text-[#3f6a4a]", dot: "bg-[#5f8a68]" },
  { value: "delivery", label: "Delivery / drop-off", chip: "bg-[#e7edf3] text-[#3f5a73]", dot: "bg-[#5b7a96]" },
  { value: "personal", label: "Personal", chip: "bg-[#f3e6e3] text-[#8a4a3c]", dot: "bg-[#b4533e]" },
  { value: "other", label: "Other", chip: "bg-muted text-foreground", dot: "bg-muted-foreground" },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.value, k])) as Record<Kind, (typeof KINDS)[number]>;
const labelOf = (a: { title: string | null; client_name: string | null; kind: Kind }) =>
  a.title?.trim() || a.client_name?.trim() || KIND[a.kind].label;

const emptyForm = (day: Date): FormState => ({
  id: null, kind: "client", title: "", client_id: null, client_name: "", date: format(day, "yyyy-MM-dd"), time: "10:00",
  duration: "30", status: "scheduled", notes: "",
});

function statusDot(s: Appointment["status"]) {
  return s === "done" ? "bg-success" : s === "cancelled" ? "bg-muted-foreground/40" : "bg-gold";
}

function CalendarPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState<Date | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm(new Date()));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Appointment | null>(null);

  const gridStart = startOfWeek(startOfMonth(month));
  const gridEnd = endOfWeek(endOfMonth(month));
  const days = useMemo(() => {
    const out: Date[] = [];
    for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) out.push(d);
    return out;
  }, [gridStart.getTime(), gridEnd.getTime()]);

  const apptQ = useQuery({
    queryKey: ["appointments", gridStart.toISOString()],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("appointments")
        .select("id, starts_at, duration_minutes, kind, title, client_id, client_name, notes, status")
        .gte("starts_at", gridStart.toISOString())
        .lt("starts_at", addDays(gridEnd, 1).toISOString())
        .order("starts_at");
      if (error) throw error;
      return (data ?? []) as Appointment[];
    },
  });
  const clientsQ = useQuery({
    queryKey: ["calendar-clients"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name, phone").order("name");
      if (error) throw error;
      return (data ?? []) as ClientLite[];
    },
  });
  const clientById = useMemo(() => new Map((clientsQ.data ?? []).map((c) => [c.id, c])), [clientsQ.data]);

  const byDay = useMemo(() => {
    const m = new Map<string, Appointment[]>();
    for (const a of apptQ.data ?? []) {
      const k = format(new Date(a.starts_at), "yyyy-MM-dd");
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return m;
  }, [apptQ.data]);
  const monthCount = (apptQ.data ?? []).filter((a) => isSameMonth(new Date(a.starts_at), month) && a.status !== "cancelled").length;
  const dayAppts = selected ? byDay.get(format(selected, "yyyy-MM-dd")) ?? [] : [];

  function openNew(day: Date) {
    setForm(emptyForm(day));
    setSearch("");
    setFormOpen(true);
  }
  function openEdit(a: Appointment) {
    const d = new Date(a.starts_at);
    setForm({
      id: a.id, kind: a.kind ?? "client", title: a.title ?? "", client_id: a.client_id, client_name: a.client_name ?? "", date: format(d, "yyyy-MM-dd"),
      time: format(d, "HH:mm"), duration: String(a.duration_minutes), status: a.status, notes: a.notes ?? "",
    });
    setSearch("");
    setFormOpen(true);
  }

  async function save() {
    if (!form.client_name.trim() && !form.title.trim()) return toast.error("Add a title or who it's with");
    if (!form.date || !form.time) return toast.error("Pick a date and time");
    setSaving(true);
    const payload = {
      starts_at: new Date(`${form.date}T${form.time}`).toISOString(),
      duration_minutes: Number(form.duration),
      kind: form.kind,
      title: form.title.trim() || null,
      client_id: form.client_id,
      client_name: form.client_name.trim() || null,
      notes: form.notes.trim() || null,
      status: form.status,
      updated_at: new Date().toISOString(),
    };
    const res = form.id
      ? await supabase.from("appointments").update(payload).eq("id", form.id)
      : await supabase.from("appointments").insert(payload);
    setSaving(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(form.id ? "Appointment updated" : "Appointment added");
    setFormOpen(false);
    setSelected(new Date(`${form.date}T12:00`));
    if (!isSameMonth(new Date(`${form.date}T12:00`), month)) setMonth(startOfMonth(new Date(`${form.date}T12:00`)));
    qc.invalidateQueries({ queryKey: ["appointments"] });
  }

  async function setStatus(a: Appointment, status: Appointment["status"]) {
    const { error } = await supabase.from("appointments").update({ status, updated_at: new Date().toISOString() }).eq("id", a.id);
    if (error) return toast.error(error.message);
    qc.invalidateQueries({ queryKey: ["appointments"] });
  }

  async function confirmDelete() {
    if (!toDelete) return;
    const { error } = await supabase.from("appointments").delete().eq("id", toDelete.id);
    if (error) return toast.error(error.message);
    toast.success("Appointment deleted");
    setToDelete(null);
    qc.invalidateQueries({ queryKey: ["appointments"] });
  }

  if (!isAdmin) {
    return (
      <AppLayout title="Calendar">
        <p className="text-sm text-muted-foreground">The calendar is only available to admins.</p>
      </AppLayout>
    );
  }

  const filteredClients = (clientsQ.data ?? []).filter((c) =>
    (c.name + " " + (c.phone ?? "")).toLowerCase().includes(search.trim().toLowerCase()),
  ).slice(0, 60);

  return (
    <AppLayout title="Calendar">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] tracking-[0.3em] text-gold uppercase">Schedule</p>
            <h2 className="text-3xl text-foreground">{format(month, "MMMM yyyy")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {monthCount} appointment{monthCount === 1 ? "" : "s"} this month
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-full border border-border bg-card p-1 shadow-sm">
              <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" onClick={() => setMonth(subMonths(month, 1))} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="sm" className="h-8 rounded-full px-4 text-xs tracking-[0.14em]" onClick={() => { setMonth(startOfMonth(new Date())); setSelected(new Date()); }}>
                TODAY
              </Button>
              <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <Button className="h-10 rounded-full px-5 text-xs tracking-[0.14em]" onClick={() => openNew(selected ?? new Date())}>
              <Plus className="mr-1.5 h-4 w-4" /> NEW EVENT
            </Button>
          </div>
        </div>

        {/* Month grid */}
        <Card className="overflow-hidden rounded-2xl p-0">
          <div className="grid grid-cols-7 border-b border-border bg-secondary/60">
            {WEEKDAYS.map((d) => (
              <div key={d} className="px-3 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const key = format(d, "yyyy-MM-dd");
              const list = byDay.get(key) ?? [];
              const inMonth = isSameMonth(d, month);
              const sel = selected && isSameDay(d, selected);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelected(d)}
                  onDoubleClick={() => openNew(d)}
                  className={[
                    "group relative flex min-h-[112px] flex-col gap-1 border-b border-r border-border p-2 text-left transition-colors",
                    "hover:bg-accent/60 focus:outline-none",
                    inMonth ? "bg-card" : "bg-muted/40",
                    sel ? "ring-2 ring-inset ring-gold" : "",
                  ].join(" ")}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={[
                        "flex h-7 w-7 items-center justify-center rounded-full text-sm",
                        isToday(d) ? "bg-primary text-primary-foreground" : inMonth ? "text-foreground" : "text-muted-foreground/60",
                      ].join(" ")}
                    >
                      {format(d, "d")}
                    </span>
                    {list.length > 0 && (
                      <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-semibold text-[#8a6a30]">{list.length}</span>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    {list.slice(0, 3).map((a) => (
                      <div
                        key={a.id}
                        className={[
                          "flex items-center gap-1.5 truncate rounded-md px-1.5 py-1 text-[11.5px]",
                          a.status === "cancelled" ? "text-muted-foreground line-through" : KIND[a.kind ?? "client"].chip,
                          a.status === "done" ? "opacity-60" : "",
                        ].join(" ")}
                      >
                        <span className="font-semibold tabular-nums">{format(new Date(a.starts_at), "h:mm")}</span>
                        <span className="truncate">{labelOf(a)}</span>
                      </div>
                    ))}
                    {list.length > 3 && <span className="px-1.5 text-[11px] text-muted-foreground">+{list.length - 3} more</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </Card>
        <p className="text-center text-xs text-muted-foreground">Click a day to see its schedule · double-click to add an appointment</p>
      </div>

      {/* Day panel */}
      <Sheet open={!!selected && !formOpen && !toDelete} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader className="text-left">
                <p className="text-[11px] tracking-[0.3em] text-gold uppercase">{format(selected, "EEEE")}</p>
                <SheetTitle className="text-2xl">{format(selected, "MMMM d, yyyy")}</SheetTitle>
              </SheetHeader>
              <div className="mt-6 space-y-3">
                {dayAppts.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                    <CalendarDays className="mx-auto h-6 w-6 text-gold" />
                    <p className="mt-2 text-sm text-muted-foreground">Nothing scheduled.</p>
                  </div>
                )}
                {dayAppts.map((a) => {
                  const c = a.client_id ? clientById.get(a.client_id) : undefined;
                  const start = new Date(a.starts_at);
                  const end = new Date(start.getTime() + a.duration_minutes * 60000);
                  return (
                    <div key={a.id} className={`rounded-2xl border border-border bg-card p-4 shadow-sm ${a.status === "cancelled" ? "opacity-60" : ""}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                            <Clock className="h-3.5 w-3.5 text-gold" />
                            {format(start, "h:mm a")} – {format(end, "h:mm a")}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                            <span className={`h-1.5 w-1.5 rounded-full ${KIND[a.kind ?? "client"].dot}`} /> {KIND[a.kind ?? "client"].label}
                          </div>
                          <div className={`mt-0.5 truncate text-base ${a.status === "cancelled" ? "line-through" : ""}`}>{labelOf(a)}</div>
                          {a.title && a.client_name && (
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><UserRound className="h-3 w-3" /> with {a.client_name}</div>
                          )}
                          {c?.phone && (
                            <a href={`tel:${c.phone}`} className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                              <Phone className="h-3 w-3" /> {c.phone}
                            </a>
                          )}
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${a.status === "done" ? "bg-success/15 text-success" : a.status === "cancelled" ? "bg-muted text-muted-foreground" : "bg-gold/15 text-[#8a6a30]"}`}>
                          {STATUS_LABEL[a.status]}
                        </span>
                      </div>
                      {a.notes && (
                        <div className="mt-3 rounded-xl bg-[#fbf7ef] p-3 text-sm leading-relaxed text-foreground ring-1 ring-[#efe3cc]">
                          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#8a6a30]">
                            <StickyNote className="h-3 w-3" /> Notes
                          </div>
                          <p className="whitespace-pre-wrap">{a.notes}</p>
                        </div>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {a.status !== "done" && (
                          <Button size="sm" variant="outline" className="h-8 rounded-full text-xs" onClick={() => setStatus(a, "done")}>
                            <Check className="mr-1 h-3.5 w-3.5" /> Mark done
                          </Button>
                        )}
                        <Button size="sm" variant="outline" className="h-8 rounded-full text-xs" onClick={() => openEdit(a)}>
                          <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-full text-xs text-destructive hover:text-destructive" onClick={() => setToDelete(a)}>
                          <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                        </Button>
                      </div>
                    </div>
                  );
                })}
                <Button className="mt-2 h-11 w-full rounded-full text-xs tracking-[0.14em]" onClick={() => openNew(selected)}>
                  <Plus className="mr-1.5 h-4 w-4" /> ADD EVENT
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Add / edit appointment */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="rounded-2xl sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-xl">{form.id ? "Edit appointment" : "New appointment"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-1.5">
              <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Type</Label>
              <div className="flex flex-wrap gap-2">
                {KINDS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    onClick={() => setForm({ ...form, kind: k.value })}
                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition ${form.kind === k.value ? "border-[#2c2823] bg-[#2c2823] text-[#f4ede2]" : "border-border bg-card text-foreground hover:border-gold"}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${k.dot} ${form.kind === k.value ? "ring-1 ring-[#f4ede2]" : ""}`} /> {k.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Title <span className="normal-case tracking-normal">(optional)</span></Label>
              <Input
                className="h-11 rounded-xl"
                placeholder={form.kind === "meeting" ? "e.g. Supplier meeting" : form.kind === "pickup" ? "e.g. Pick up order at Purolator" : "e.g. Follow-up visit"}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">With <span className="normal-case tracking-normal">(a client or anyone)</span></Label>
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="h-11 justify-start rounded-xl font-normal">
                    <UserRound className="mr-2 h-4 w-4 text-gold" />
                    {form.client_name ? form.client_name : <span className="text-muted-foreground">Search clients or type any name…</span>}
                    {form.client_name && !form.client_id && <span className="ml-auto rounded-full bg-gold/15 px-2 py-0.5 text-[10px] text-[#8a6a30]">NAME</span>}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command shouldFilter={false}>
                    <CommandInput placeholder="Type a name or phone…" value={search} onValueChange={setSearch} />
                    <CommandList>
                      <CommandEmpty>No matching clients — use the name above.</CommandEmpty>
                      {form.client_name && (
                        <CommandGroup>
                          <CommandItem value="__clear__" onSelect={() => { setForm({ ...form, client_id: null, client_name: "" }); setPickerOpen(false); }}>
                            <span className="text-muted-foreground">Clear (no one)</span>
                          </CommandItem>
                        </CommandGroup>
                      )}
                      {search.trim() && (
                        <CommandGroup>
                          <CommandItem
                            value={"__new__" + search}
                            onSelect={() => { setForm({ ...form, client_id: null, client_name: search.trim() }); setPickerOpen(false); }}
                          >
                            <Plus className="mr-2 h-4 w-4 text-gold" /> Use “{search.trim()}”
                          </CommandItem>
                        </CommandGroup>
                      )}
                      <CommandGroup heading="Clients">
                        {filteredClients.map((c) => (
                          <CommandItem
                            key={c.id}
                            value={c.id}
                            onSelect={() => { setForm({ ...form, client_id: c.id, client_name: c.name }); setPickerOpen(false); }}
                          >
                            <span className="truncate">{c.name}</span>
                            {c.phone && <span className="ml-auto pl-3 text-xs text-muted-foreground">{c.phone}</span>}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Date</Label>
                <Input type="date" className="h-11 rounded-xl" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Time</Label>
                <Input type="time" step={300} className="h-11 rounded-xl" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Length</Label>
                <Select value={form.duration} onValueChange={(v) => setForm({ ...form, duration: v })}>
                  <SelectTrigger className="h-11 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DURATIONS.map((d) => <SelectItem key={d} value={d}>{Number(d) < 60 ? `${d} min` : `${Number(d) / 60} hr${d === "60" ? "" : "s"}`}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as Appointment["status"] })}>
                  <SelectTrigger className="h-11 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(STATUS_LABEL) as Appointment["status"][]).map((s) => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                <StickyNote className="h-3 w-3 text-gold" /> Notes
              </Label>
              <Textarea
                rows={5}
                placeholder="Details, address, what's being picked up, reminders…"
                className="rounded-xl bg-[#fbf7ef] leading-relaxed"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="rounded-full" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button className="rounded-full px-6" onClick={save} disabled={saving}>{saving ? "Saving…" : form.id ? "Save changes" : "Add appointment"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this appointment?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete && `${labelOf(toDelete)} · ${format(new Date(toDelete.starts_at), "MMM d, h:mm a")}. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Keep</AlertDialogCancel>
            <AlertDialogAction className="rounded-full bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
