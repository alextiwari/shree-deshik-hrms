import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/location.dart';
import '../core/theme.dart';
import 'common.dart';
import '../core/lang.dart';

/// Task system in the app: my tasks, tasks I gave, my follow-ups; task details with checklist, chat, timer,
/// photo proof, approve with stars, reopen, transfer; new task (voice typing, group, checklist, recurring…).
const _pri = {'urgent': Brand.err, 'high': Brand.warn, 'medium': Brand.blue, 'low': Colors.grey};
const _st = {'open': 'करना है', 'reopened': 'फिर से खुला', 'in_progress': 'चल रहा', 'paused': 'रुका', 'submitted': 'Check होना है', 'completed': 'पूरा ✓', 'cancelled': 'Cancelled'};

class TasksPage extends StatefulWidget { const TasksPage({super.key}); @override State<TasksPage> createState() => _TasksState(); }
class _TasksState extends State<TasksPage> {
  int k = 0; List people = [];
  @override void initState() { super.initState(); Api.I.get('/tasks-assignable').then((v) { if (mounted) setState(() => people = List.from(v)); }).catchError((_) {}); }
  @override Widget build(BuildContext c) {
    final canGive = people.any((p) => p['id'] != null);
    return DefaultTabController(length: 3, child: Scaffold(
      appBar: AppBar(title: Text(L.t('Tasks')), bottom: TabBar(tabs: [Tab(text: L.t('मेरे task')), Tab(text: L.t('मैंने दिए')), Tab(text: 'Follow-up')])),
      floatingActionButton: canGive ? FloatingActionButton.extended(onPressed: () async { final ok = await Navigator.push(c, MaterialPageRoute(builder: (_) => NewTaskPage(people: people))); if (ok == true) setState(() => k++); }, icon: const Icon(Icons.add_task), label: Text(L.t('नया task'))) : null,
      body: TabBarView(children: [for (final v in ['mine', 'given', 'follow']) _TaskList(key: ValueKey('$v$k'), view: v)])));
  }
}

class _TaskList extends StatelessWidget {
  final String view; const _TaskList({super.key, required this.view});
  @override Widget build(BuildContext c) => Loader<List>(load: () async => List.from(await Api.I.get('/tasks?view=$view')), builder: (c, d, reload) {
    if (d.isEmpty) return ListView(children: [SizedBox(height: 120), Center(child: Text(L.t('कोई task नहीं 👍')))]);
    final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    return ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [for (final t in d) Card(child: InkWell(borderRadius: BorderRadius.circular(16),
      onTap: () async { await Navigator.push(c, MaterialPageRoute(builder: (_) => TaskDetailPage(id: t['id']))); reload(); },
      child: Container(decoration: BoxDecoration(border: Border(left: BorderSide(color: _pri[t['priority']] ?? Brand.blue, width: 4))), padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [if (t['is_private'] == true) const Padding(padding: EdgeInsets.only(right: 4), child: Icon(Icons.lock, size: 14)), Expanded(child: Text('${t['title']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
          if (t['overdue'] == true) chip('late') else chip('${t['status']}')]),
        const SizedBox(height: 6),
        Wrap(spacing: 10, runSpacing: 4, children: [
          Text(view == 'mine' ? 'दिया: ${(t['assigned_by_name'] ?? '').toString().trim()}' : 'करेगा: ${t['assignee']}', style: TextStyle(fontSize: 12, color: muted)),
          if (t['due_date'] != null) Text('📅 ${dmy(t['due_date'])}', style: TextStyle(fontSize: 12, color: t['overdue'] == true ? Brand.err : muted)),
          if ((t['check_total'] ?? 0) > 0) Text('☑ ${t['check_done']}/${t['check_total']}', style: TextStyle(fontSize: 12, color: muted)),
          if ((t['comments'] ?? 0) > 0) Text('💬 ${t['comments']}', style: TextStyle(fontSize: 12, color: muted)),
          if (t['site'] != null) Text('📍 ${t['site']}', style: TextStyle(fontSize: 12, color: muted)),
        ]),
      ]))))]);
  });
}

class TaskDetailPage extends StatefulWidget { final int id; const TaskDetailPage({super.key, required this.id}); @override State<TaskDetailPage> createState() => _DetailState(); }
class _DetailState extends State<TaskDetailPage> {
  Map? t; bool busy = false; final msg = TextEditingController();
  @override void initState() { super.initState(); load(); }
  Future<void> load() async { try { final v = await Api.I.get('/tasks/${widget.id}'); if (mounted) setState(() => t = Map.from(v)); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } }
  Future<void> run(Future<dynamic> Function() f, String ok) async {
    setState(() => busy = true);
    try { await f(); if (mounted) toast(context, ok); await load(); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Future<String?> photo() async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 65, maxWidth: 1400); if (x == null) return null; final f = await Api.I.upload('/me/files?purpose=task', File(x.path)); return f['id']; }

  Future<void> start() async {
    Map<String, dynamic> body = {};
    if (t!['require_at_site'] == true) { final p = await Tracker.accurate(); if (p != null) body = {'latitude': p.latitude, 'longitude': p.longitude, 'accuracy_m': p.accuracy}; }
    await run(() => Api.I.post('/me/tasks/${widget.id}/start', body), L.t('Task शुरू ✓'));
  }
  Future<void> submit() async {
    final note = TextEditingController(); String? before, after;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('काम पूरा हुआ'), style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      TextField(controller: note, maxLines: 3, decoration: InputDecoration(labelText: L.t('क्या किया (note)'), suffixIcon: MicButton(controller: note))), const SizedBox(height: 10),
      Row(children: [
        Expanded(child: OutlinedButton.icon(onPressed: () async { final id = await photo(); if (id != null) set(() => before = id); }, icon: Icon(before == null ? Icons.photo_camera_outlined : Icons.check_circle, color: before == null ? null : Brand.ok), label: Text(L.t('पहले की photo')))),
        const SizedBox(width: 8),
        Expanded(child: OutlinedButton.icon(onPressed: () async { final id = await photo(); if (id != null) set(() => after = id); }, icon: Icon(after == null ? Icons.photo_camera : Icons.check_circle, color: after == null ? null : Brand.ok), label: Text(t!['require_photo'] == true ? L.t('बाद की photo *') : L.t('बाद की photo')))),
      ]),
      const SizedBox(height: 14), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Submit करें'))),
    ]))));
    if (ok != true) return;
    await run(() => Api.I.post('/me/tasks/${widget.id}/status', {'status': 'submitted', if (note.text.trim().isNotEmpty) 'completion_note': note.text.trim(), if (before != null) 'before_file_id': before, if (after != null) 'after_file_id': after}), L.t('Submit हो गया ✓'));
  }
  Future<void> approve() async {
    int stars = 5; final note = TextEditingController();
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Approve और rating'), style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [for (var i = 1; i <= 5; i++) IconButton(iconSize: 36, onPressed: () => set(() => stars = i), icon: Icon(i <= stars ? Icons.star_rounded : Icons.star_border_rounded, color: const Color(0xFFE0A100)))]),
      TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note (optional)'), suffixIcon: MicButton(controller: note))), const SizedBox(height: 14),
      FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Approve ✓'))),
    ]))));
    if (ok == true) await run(() => Api.I.post('/tasks/${widget.id}/decide', {'decision': 'complete', 'rating': stars, if (note.text.trim().isNotEmpty) 'comment': note.text.trim()}), 'Approved ✓');
  }
  Future<String?> ask(String title, {String hint = ''}) async {
    final ctl = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(title), content: TextField(controller: ctl, autofocus: true, decoration: InputDecoration(hintText: hint, suffixIcon: MicButton(controller: ctl))),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('OK'))]));
    return ok == true ? ctl.text.trim() : null;
  }
  Future<void> transfer() async {
    final people = List.from(await Api.I.get('/tasks-assignable'));
    if (!mounted) return;
    final to = await showModalBottomSheet<int>(context: context, builder: (c) => ListView(children: [ListTile(title: Text(L.t('किसे सौंपें?'), style: TextStyle(fontWeight: FontWeight.w800))),
      for (final p in people) if (p['id'] != t!['assigned_to']) ListTile(title: Text('${p['name']}'), subtitle: Text('${p['designation'] ?? ''}'), onTap: () => Navigator.pop(c, p['id'] as int))]));
    if (to == null) return; final note = await ask('Note (optional)');
    await run(() => Api.I.post('/tasks/${widget.id}/transfer', {'to': to, if (note != null && note.isNotEmpty) 'note': note}), L.t('Task सौंप दिया ✓'));
  }
  Future<void> expense() async {
    final a = await ask(L.t('ख़र्च (₹)'), hint: '500'); if (a == null || num.tryParse(a) == null) return;
    final n = await ask(L.t('किस चीज़ का ख़र्च?')) ?? '';
    await run(() => Api.I.post('/tasks/${widget.id}/comments', {'kind': 'expense', 'amount': num.parse(a), 'body': n}), L.t('ख़र्च जोड़ा'));
  }

  @override Widget build(BuildContext c) {
    final d = t; final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    if (d == null) return Scaffold(appBar: AppBar(title: Text(L.t('Task'))), body: const Center(child: CircularProgressIndicator()));
    final st = d['status'] as String; final mine = d['is_assignee'] == true; final mgr = d['can_manage'] == true;
    final checklist = List.from(d['checklist'] ?? []); final comments = List.from(d['comments'] ?? []);
    Widget kv(String k, String v) => Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [SizedBox(width: 110, child: Text(k, style: TextStyle(color: muted, fontSize: 13))), Expanded(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w600)))]));
    return Scaffold(appBar: AppBar(title: Text('${d['title']}'), actions: [
        if (d['whatsapp_url'] != null) IconButton(tooltip: 'WhatsApp', icon: const Icon(Icons.chat), onPressed: () => launchUrl(Uri.parse(d['whatsapp_url']), mode: LaunchMode.externalApplication)),
        if ((mgr || mine) && !['completed', 'cancelled'].contains(st)) PopupMenuButton<String>(onSelected: (v) { if (v == 'transfer') transfer(); if (v == 'expense') expense(); if (v == 'cancel') run(() => Api.I.post('/tasks/${widget.id}/decide', {'decision': 'cancel'}), 'Cancelled'); },
          itemBuilder: (_) => [PopupMenuItem(value: 'transfer', child: Text(L.t('किसी और को सौंपें'))), PopupMenuItem(value: 'expense', child: Text(L.t('ख़र्च जोड़ें'))), if (mgr) PopupMenuItem(value: 'cancel', child: Text(L.t('Task cancel करें')))]),
      ]),
      body: RefreshIndicator(onRefresh: load, child: ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Wrap(spacing: 6, children: [chip(st), chip('${d['priority']}'), if (d['is_private'] == true) chip(L.t('गुप्त')), if (d['recurring_from'] != null) chip(L.t('रोज़/बार-बार'))]),
          const SizedBox(height: 8), Text(L.t(_st[st] ?? st), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
          if ((d['description'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${d['description']}')),
          const Divider(height: 22),
          kv(L.t('करने वाला'), '${d['assignee']}'), kv(L.t('देने वाला'), '${(d['assigned_by_name'] ?? d['assigned_by_email'] ?? '').toString().trim()}'),
          if (d['follow_up_name'] != null) kv('Follow-up', '${d['follow_up_name']}'),
          if (d['due_date'] != null) kv('Due', '${dmy(d['due_date'])}${d['due_time'] != null ? ' ${d['due_time'].toString().substring(0, 5)}' : ''}'),
          if (d['site'] != null) kv('Site', '${d['site']}'),
          kv(L.t('समय लगा'), hm((d['time_spent_total'] ?? 0) as int)),
          if (d['budget'] != null || (num.tryParse('${d['spent']}') ?? 0) > 0) kv(L.t('ख़र्च / budget'), '${inr(d['spent'])} / ${d['budget'] == null ? '—' : inr(d['budget'])}'),
          if (d['rating'] != null) kv('Rating', '★' * (d['rating'] as int)),
          if (d['depends_on'] != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('पहले पूरा होना चाहिए: ${d['depends_title']} (${d['depends_status']})', style: TextStyle(color: d['depends_status'] == 'completed' ? Brand.ok : Brand.warn))),
          if (d['require_photo'] == true) Text(L.t('📷 काम पूरा होने की photo ज़रूरी'), style: TextStyle(fontSize: 12, color: muted)),
          if (d['require_at_site'] == true) Text(L.t('📍 Site पर पहुँचकर ही शुरू होगा'), style: TextStyle(fontSize: 12, color: muted)),
        ]))),
        const SizedBox(height: 10),
        if (mine && ['open', 'reopened', 'paused'].contains(st)) FilledButton.icon(onPressed: busy ? null : start, icon: const Icon(Icons.play_arrow), label: Text(st == 'paused' ? L.t('फिर शुरू करें') : L.t('काम शुरू करें'))),
        if (mine && st == 'in_progress') Row(children: [Expanded(child: OutlinedButton.icon(onPressed: busy ? null : () => run(() => Api.I.post('/me/tasks/${widget.id}/pause'), L.t('रोका')), icon: const Icon(Icons.pause), label: Text(L.t('रोकें')))), const SizedBox(width: 8),
          Expanded(child: FilledButton.icon(onPressed: busy ? null : submit, icon: const Icon(Icons.check), label: Text(L.t('पूरा हुआ'))))]),
        if (mine && ['open', 'reopened', 'paused'].contains(st)) TextButton(onPressed: busy ? null : submit, child: Text(L.t('सीधा पूरा हुआ बताएँ'))),
        if (mgr && st == 'submitted') Row(children: [Expanded(child: OutlinedButton.icon(onPressed: busy ? null : () async { final r = await ask(L.t('Reopen का कारण')); if (r != null && r.isNotEmpty) await run(() => Api.I.post('/tasks/${widget.id}/decide', {'decision': 'reopen', 'comment': r}), L.t('फिर से खोला')); }, icon: const Icon(Icons.replay), label: Text(L.t('Reopen')))),
          const SizedBox(width: 8), Expanded(child: FilledButton.icon(onPressed: busy ? null : approve, icon: const Icon(Icons.star), label: Text(L.t('Approve'))))]),
        if (mgr && st == 'completed') OutlinedButton.icon(onPressed: busy ? null : () async { final r = await ask(L.t('Reopen का कारण')); if (r != null && r.isNotEmpty) await run(() => Api.I.post('/tasks/${widget.id}/decide', {'decision': 'reopen', 'comment': r}), L.t('फिर से खोला')); }, icon: const Icon(Icons.replay), label: Text(L.t('Reopen'))),
        if (checklist.isNotEmpty) ...[const SizedBox(height: 12), Section('Checklist (${checklist.where((x) => x['done'] == true).length}/${checklist.length})'),
          Card(child: Column(children: [for (final i in checklist) CheckboxListTile(value: i['done'] == true, title: Text('${i['text']}', style: TextStyle(decoration: i['done'] == true ? TextDecoration.lineThrough : null)),
            onChanged: busy || st == 'completed' ? null : (v) => run(() => Api.I.post('/tasks/${widget.id}/checklist/${i['id']}', {'done': v == true}), 'Saved'))]))],
        if (d['before_file_id'] != null || d['after_file_id'] != null) ...[const SizedBox(height: 12), Section(L.t('Photos')), Row(children: [
          for (final e in {L.t('पहले'): d['before_file_id'], L.t('बाद में'): d['after_file_id']}.entries) if (e.value != null) Expanded(child: Padding(padding: const EdgeInsets.all(4), child: Column(children: [ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(Api.I.fileUrl(e.value), height: 140, fit: BoxFit.cover)), Text(e.key, style: TextStyle(fontSize: 12, color: muted))])))])],
        const SizedBox(height: 12), Section(L.t('बातचीत')),
        Card(child: Padding(padding: const EdgeInsets.all(8), child: Column(children: [
          for (final m in comments) m['kind'] == 'system'
            ? Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Text('${hhmm(m['created_at'])} · ${m['author'] ?? ''}: ${m['body'] ?? ''}', style: TextStyle(fontSize: 11.5, color: muted)))
            : ListTile(contentPadding: EdgeInsets.zero, leading: Avatar(name: '${m['author'] ?? '?'}', url: m['author_photo'] == null ? null : Api.I.fileUrl(m['author_photo']), size: 34),
                title: Text('${m['author'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (m['kind'] == 'expense') Text('ख़र्च ${inr(m['amount'])}', style: const TextStyle(color: Brand.warn, fontWeight: FontWeight.w700)),
                  if ((m['body'] ?? '').toString().isNotEmpty) Text('${m['body']}'),
                  if (m['file_id'] != null && m['kind'] != 'voice') Padding(padding: const EdgeInsets.only(top: 4), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(Api.I.fileUrl(m['file_id']), height: 140, fit: BoxFit.cover))),
                  Text(hhmm(m['created_at']), style: TextStyle(fontSize: 11, color: muted))])),
          Row(children: [
            IconButton(icon: const Icon(Icons.photo_camera_outlined), onPressed: busy ? null : () async { final id = await photo(); if (id != null) await run(() => Api.I.post('/tasks/${widget.id}/comments', {'file_id': id, 'kind': 'photo', if (msg.text.trim().isNotEmpty) 'body': msg.text.trim()}), L.t('Photo भेजी')); msg.clear(); }),
            Expanded(child: TextField(controller: msg, decoration: InputDecoration(hintText: L.t('लिखें या 🎤 बोलें…'), suffixIcon: MicButton(controller: msg)))),
            IconButton(icon: const Icon(Icons.send, color: Brand.orange), onPressed: busy ? null : () async { if (msg.text.trim().isEmpty) return; final b = msg.text.trim(); msg.clear(); await run(() => Api.I.post('/tasks/${widget.id}/comments', {'body': b}), L.t('भेजा')); }),
          ]),
        ]))),
        const SizedBox(height: 30),
      ]))])));
  }
}

class NewTaskPage extends StatefulWidget { final List people; final Map? parent; const NewTaskPage({super.key, required this.people, this.parent}); @override State<NewTaskPage> createState() => _NewState(); }
class _NewState extends State<NewTaskPage> {
  final title = TextEditingController(), desc = TextEditingController(), item = TextEditingController();
  final Set<int> who = {}; int? follow; String priority = 'medium', repeat = ''; DateTime? due; bool photo = false, atSite = false, private = false; List<String> steps = []; List templates = []; bool busy = false;
  @override void initState() { super.initState(); Api.I.get('/task-templates').then((v) { if (mounted) setState(() => templates = List.from(v)); }).catchError((_) {}); }
  Future<void> save() async {
    if (title.text.trim().isEmpty || who.isEmpty) { toast(context, L.t('Task और किसको देना है, दोनों भरें'), error: true); return; }
    setState(() => busy = true);
    try {
      await Api.I.post('/tasks', {'title': title.text.trim(), if (desc.text.trim().isNotEmpty) 'description': desc.text.trim(), 'assignees': who.toList(), if (follow != null) 'follow_up_by': follow, 'priority': priority,
        if (due != null) 'due_date': ymd(due!), if (steps.isNotEmpty) 'checklist': steps, 'require_photo': photo, 'require_at_site': atSite, 'is_private': private, if (repeat.isNotEmpty) 'recurrence': {'every': repeat},
        if (widget.parent != null) 'parent_id': widget.parent!['id']});
      if (mounted) { toast(context, who.length > 1 ? 'Task ${who.length} लोगों को दिया ✓' : L.t('Task दिया ✓')); Navigator.pop(context, true); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(widget.parent == null ? L.t('नया task') : 'Sub-task')), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    if (templates.isNotEmpty) Wrap(spacing: 6, runSpacing: 6, children: [for (final t in templates) ActionChip(label: Text('${t['title']}'), onPressed: () => setState(() { title.text = title.text.isEmpty ? '${t['title']}' : title.text; desc.text = '${t['description'] ?? ''}'; steps = List<String>.from(t['checklist'] ?? []); photo = t['require_photo'] == true; atSite = t['require_at_site'] == true; }))]),
    const SizedBox(height: 10),
    TextField(controller: title, decoration: InputDecoration(labelText: L.t('Task *'), suffixIcon: MicButton(controller: title))), const SizedBox(height: 10),
    TextField(controller: desc, maxLines: 3, decoration: InputDecoration(labelText: L.t('Details'), suffixIcon: MicButton(controller: desc))), const SizedBox(height: 14),
    Text(L.t('किसको देना है * (एक से ज़्यादा = group task)'), style: TextStyle(fontWeight: FontWeight.w700)), const SizedBox(height: 6),
    Wrap(spacing: 6, runSpacing: 6, children: [for (final p in widget.people) FilterChip(label: Text('${p['name']}'), selected: who.contains(p['id']), onSelected: (v) => setState(() { if (v) { who.add(p['id'] as int); } else { who.remove(p['id']); } }))]),
    const SizedBox(height: 14),
    DropdownButtonFormField<int?>(value: follow, decoration: InputDecoration(labelText: L.t('Follow-up कौन लेगा')), items: [DropdownMenuItem<int?>(value: null, child: Text(L.t('मैं ख़ुद'))), for (final p in widget.people) DropdownMenuItem<int?>(value: p['id'] as int, child: Text('${p['name']}'))], onChanged: (v) => setState(() => follow = v)),
    const SizedBox(height: 10),
    Wrap(spacing: 6, children: [for (final p in ['low', 'medium', 'high', 'urgent']) ChoiceChip(label: Text(p), selected: priority == p, onSelected: (_) => setState(() => priority = p))]),
    const SizedBox(height: 6),
    ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(due == null ? L.t('Due date चुनें') : dmy(ymd(due!))), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 1)), lastDate: DateTime.now().add(const Duration(days: 365)), initialDate: due ?? DateTime.now()); if (d != null) setState(() => due = d); }),
    Wrap(spacing: 6, children: [for (final e in {'': L.t('एक बार'), 'daily': L.t('रोज़'), 'weekly': L.t('हर हफ़्ते'), 'monthly': L.t('हर महीने')}.entries) ChoiceChip(label: Text(e.value), selected: repeat == e.key, onSelected: (_) => setState(() => repeat = e.key))]),
    const SizedBox(height: 12), Text(L.t('Checklist / steps'), style: TextStyle(fontWeight: FontWeight.w700)),
    for (final (i, s) in steps.indexed) ListTile(dense: true, contentPadding: EdgeInsets.zero, leading: const Icon(Icons.check_box_outline_blank), title: Text(s), trailing: IconButton(icon: const Icon(Icons.close), onPressed: () => setState(() => steps.removeAt(i)))),
    Row(children: [Expanded(child: TextField(controller: item, decoration: InputDecoration(hintText: L.t('Step लिखें'), suffixIcon: MicButton(controller: item)))), IconButton(icon: const Icon(Icons.add_circle, color: Brand.orange), onPressed: () { if (item.text.trim().isNotEmpty) setState(() { steps.add(item.text.trim()); item.clear(); }); })]),
    SwitchListTile(contentPadding: EdgeInsets.zero, value: photo, onChanged: (v) => setState(() => photo = v), title: Text(L.t('काम पूरा होने की photo ज़रूरी'))),
    SwitchListTile(contentPadding: EdgeInsets.zero, value: atSite, onChanged: (v) => setState(() => atSite = v), title: Text(L.t('Site पर पहुँचकर ही शुरू हो'))),
    SwitchListTile(contentPadding: EdgeInsets.zero, value: private, onChanged: (v) => setState(() => private = v), title: Text(L.t('गुप्त task')), subtitle: Text(L.t('सिर्फ़ देने वाला, करने वाला और follow-up देखेंगे'))),
    const SizedBox(height: 12), FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.send), label: Text(L.t('Task दें'))), const SizedBox(height: 30),
  ]))]));
}

/// Supervisor: site daily report (DPR) with photos, labour count, weather, work-stopped day.
class SiteReportPage extends StatefulWidget { const SiteReportPage({super.key}); @override State<SiteReportPage> createState() => _DprState(); }
class _DprState extends State<SiteReportPage> {
  List sites = []; int? site; String weather = 'sunny'; bool stopped = false, busy = false; final done = TextEditingController(), plan = TextEditingController(), issues = TextEditingController(), reason = TextEditingController(), labour = TextEditingController(); final List<String> photos = [];
  @override void initState() { super.initState(); Api.I.get('/my-sites').then((v) { if (mounted) setState(() { sites = List.from(v); if (sites.length == 1) site = sites.first['id']; }); }).catchError((_) {}); }
  Future<void> save() async {
    if (site == null || done.text.trim().isEmpty) { toast(context, L.t('Site और आज का काम भरें'), error: true); return; }
    setState(() => busy = true);
    try {
      await Api.I.post('/site-reports', {'site_id': site, 'weather': weather, 'work_stopped': stopped, if (stopped) 'stop_reason': reason.text.trim(), 'work_done': done.text.trim(), if (plan.text.trim().isNotEmpty) 'tomorrow_plan': plan.text.trim(),
        if (issues.text.trim().isNotEmpty) 'issues': issues.text.trim(), if (int.tryParse(labour.text) != null) 'labour_count': int.parse(labour.text), 'photo_ids': photos});
      if (mounted) { toast(context, L.t('Site report भेज दी ✓')); Navigator.pop(context); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Site daily report'))), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    DropdownButtonFormField<int>(value: site, decoration: InputDecoration(labelText: L.t('Site *')), items: [for (final s in sites) DropdownMenuItem(value: s['id'] as int, child: Text('${s['name']}'))], onChanged: (v) => setState(() => site = v)),
    const SizedBox(height: 12), Text(L.t('आज का मौसम'), style: TextStyle(fontWeight: FontWeight.w700)),
    Wrap(spacing: 6, children: [for (final e in {'sunny': L.t('☀️ धूप'), 'cloudy': L.t('☁️ बादल'), 'rain': L.t('🌧️ बारिश'), 'heavy_rain': L.t('⛈️ तेज़ बारिश')}.entries) ChoiceChip(label: Text(e.value), selected: weather == e.key, onSelected: (_) => setState(() => weather = e.key))]),
    SwitchListTile(contentPadding: EdgeInsets.zero, value: stopped, onChanged: (v) => setState(() => stopped = v), title: Text(L.t('आज काम बंद रहा'))),
    if (stopped) TextField(controller: reason, decoration: InputDecoration(labelText: L.t('काम क्यों बंद रहा *'), suffixIcon: MicButton(controller: reason))),
    const SizedBox(height: 10), TextField(controller: labour, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('मज़दूर कितने थे'))),
    const SizedBox(height: 10), TextField(controller: done, maxLines: 4, decoration: InputDecoration(labelText: L.t('आज क्या काम हुआ *'), suffixIcon: MicButton(controller: done))),
    const SizedBox(height: 10), TextField(controller: plan, maxLines: 2, decoration: InputDecoration(labelText: L.t('कल का plan'), suffixIcon: MicButton(controller: plan))),
    const SizedBox(height: 10), TextField(controller: issues, maxLines: 2, decoration: InputDecoration(labelText: L.t('कोई समस्या / ज़रूरत'), suffixIcon: MicButton(controller: issues))),
    const SizedBox(height: 12), Text('Site photos (${photos.length}/8)', style: const TextStyle(fontWeight: FontWeight.w700)), const SizedBox(height: 6),
    Wrap(spacing: 8, runSpacing: 8, children: [
      for (final p in photos) ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(Api.I.fileUrl(p), width: 80, height: 80, fit: BoxFit.cover)),
      if (photos.length < 8) InkWell(onTap: busy ? null : () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 60, maxWidth: 1400); if (x == null) return; setState(() => busy = true);
          try { final f = await Api.I.upload('/me/files?purpose=task', File(x.path)); setState(() => photos.add(f['id'])); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); } },
        child: Container(width: 80, height: 80, decoration: BoxDecoration(borderRadius: BorderRadius.circular(8), border: Border.all(color: Brand.orange)), child: const Icon(Icons.add_a_photo, color: Brand.orange))),
    ]),
    const SizedBox(height: 18), FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.send), label: Text(L.t('Report भेजें'))), const SizedBox(height: 30),
  ]))]));
}

/// Manager / supervisor: my team today with punch reminder, call, WhatsApp.
class MyTeamPage extends StatelessWidget {
  const MyTeamPage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('My Team'))), body: Loader<Map>(load: () async => Map.from(await Api.I.get('/team/today')), builder: (c, d, reload) {
    final rows = List.from(d['rows'] ?? []); final s = Map.from(d['summary'] ?? {}); final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    Widget stat(String v, String l, Color col) => Expanded(child: Column(children: [Text(v, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: col)), Text(l, style: TextStyle(fontSize: 11, color: muted))]));
    return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(child: Padding(padding: const EdgeInsets.all(12), child: Row(children: [stat('${s['total'] ?? 0}', 'Team', Brand.navy2), stat('${s['present'] ?? 0}', L.t('आए'), Brand.ok), stat('${s['not_in'] ?? 0}', L.t('नहीं आए'), Brand.err), stat('${s['late'] ?? 0}', 'Late', Brand.warn), stat('${s['overdue_tasks'] ?? 0}', 'Late task', Brand.err)]))),
      if ((s['not_in'] ?? 0) > 0) FilledButton.icon(onPressed: () async { try { final r = await Api.I.post('/team/remind', {}); if (c.mounted) toast(c, '${r['sent']} लोगों को reminder भेजा ✓'); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, icon: const Icon(Icons.notifications_active), label: Text(L.t('जो नहीं आए, सबको punch reminder'))),
      const SizedBox(height: 8),
      for (final r in rows) Card(child: ListTile(
        leading: Avatar(name: '${r['name']}', url: r['photo_file_id'] == null ? null : Api.I.fileUrl(r['photo_file_id']), size: 44),
        title: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${r['punch_in_at'] == null ? (r['status'] == 'on_leave' ? L.t('छुट्टी पर') : L.t('अभी नहीं आया')) : 'In ${hhmm(r['punch_in_at'])}${(r['late_minutes'] ?? 0) > 0 ? ' · ${r['late_minutes']}m late' : ''}${r['punch_out_at'] != null ? ' · Out ${hhmm(r['punch_out_at'])}' : ''}'}\nTasks: ${r['open_tasks']}${(r['overdue_tasks'] ?? 0) > 0 ? ' (${r['overdue_tasks']} late)' : ''}${r['in_within_geofence'] == false ? ' · site से बाहर' : ''}'),
        isThreeLine: true,
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          if (r['punch_in_at'] == null) IconButton(tooltip: L.t('Reminder'), icon: const Icon(Icons.notifications_active_outlined, color: Brand.orange), onPressed: () async { try { await Api.I.post('/team/remind', {'employee_ids': [r['id']]}); if (c.mounted) toast(c, L.t('Reminder भेजा ✓')); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }),
          if (r['phone'] != null) IconButton(tooltip: L.t('Call'), icon: const Icon(Icons.call, color: Brand.ok), onPressed: () => launchUrl(Uri.parse('tel:${r['phone']}'))),
        ]))),
    ]))]);
  }));
}
