import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'tasks.dart';
import 'admin.dart';
import '../core/lang.dart';

const _gold = Color(0xFFD4AF37);
const _purposes = {'client': 'Client', 'supplier': 'Supplier', 'contractor': 'Contractor', 'bank': 'Bank', 'government': 'Government', 'payment': 'Payment', 'interview': 'Job interview', 'internal': 'Internal', 'personal': 'Personal', 'other': 'Other'};
const _thoughts = ['मज़बूत नींव ही ऊँची इमारत बनाती है।', 'आज का छोटा कदम, कल की बड़ी सफलता।', 'टीम साथ हो तो हर लक्ष्य आसान है।', 'गुणवत्ता से कभी समझौता नहीं।', 'समय पर काम, भरोसे की पहचान।', 'हर ईंट में मेहनत, हर घर में सपना।', 'Your Future, Our Foundation.'];

/// (86) Founder / Director home: greeting, today at a glance, only-what-matters, meetings, site photos, celebrations.
class OwnerHome extends StatelessWidget {
  final void Function(int, [String?]) go; const OwnerHome({super.key, required this.go});
  @override Widget build(BuildContext c) => Loader<Map>(load: () async => Map.from(await Api.I.get('/owner/today')), builder: (c, o, reload) {
    final me = Map.from(o['me'] ?? {}); final att = Map.from(o['attendance'] ?? {}); final tasks = Map.from(o['tasks'] ?? {}); final money = Map.from(o['money'] ?? {}); final vis = Map.from(o['visitors'] ?? {});
    final muted = Theme.of(c).colorScheme.onSurfaceVariant; final now = DateTime.now();
    void open(Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => w)).then((_) => reload());
    Widget kpi(IconData i, String label, String big, String sub, Color col, VoidCallback onTap) => Card(child: InkWell(borderRadius: BorderRadius.circular(16), onTap: onTap, child: Container(
      decoration: BoxDecoration(border: Border(top: BorderSide(color: col, width: 4))), padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Icon(i, color: col, size: 20), const SizedBox(width: 6), Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)))]),
        const SizedBox(height: 6), Text(big, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: col)), Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: muted))]))));
    final imp = List.from(o['important'] ?? []); final meets = List.from(o['meetings'] ?? []); final photos = List.from(o['site_photos'] ?? []); final cel = List.from(o['celebrations'] ?? []);
    return ListView(padding: EdgeInsets.zero, children: [
      Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF0E1B36), Brand.navy, Brand.navy3])),
        padding: EdgeInsets.fromLTRB(20, MediaQuery.of(c).padding.top + 18, 20, 70), child: Row(children: [
          Avatar(name: '${me['first_name'] ?? ''} ${me['last_name'] ?? ''}', url: me['photo_file_id'] == null ? null : Api.I.fileUrl(me['photo_file_id']), size: 64, ring: _gold),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${o['greeting']}, ${me['first_name'] ?? ''} Sir 🙏', style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800)),
            Text(dmy(o['date']), style: const TextStyle(color: Colors.white70)),
            const SizedBox(height: 6), Text('“${L.t(_thoughts[now.day % _thoughts.length])}”', style: const TextStyle(color: _gold, fontStyle: FontStyle.italic, fontSize: 12.5)),
          ])),
        ])),
      Transform.translate(offset: const Offset(0, -52), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        GridView.count(crossAxisCount: MediaQuery.of(c).size.width > 700 ? 3 : 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), childAspectRatio: 1.45, mainAxisSpacing: 4, crossAxisSpacing: 4, children: [
          kpi(Icons.groups, L.t('आज की हाज़िरी'), '${att['present'] ?? 0}/${att['total'] ?? 0}', '${att['absent'] ?? 0} नहीं आए · ${att['on_leave'] ?? 0} छुट्टी · ${att['late'] ?? 0} late', Brand.ok, () => open(const TeamToday())),
          kpi(Icons.engineering, L.t('Sites पर'), '${att['working'] ?? 0}', List.from(o['sites'] ?? []).take(3).map((s) => '${s['site']}: ${s['n']}').join(' · '), Brand.orange, () => open(const TeamToday())),
          kpi(Icons.task_alt, 'Tasks', '${tasks['done_today'] ?? 0}', 'आज पूरे · ${tasks['overdue'] ?? 0} देर से · ${tasks['to_check'] ?? 0} check', Brand.blue, () => open(const TasksPage())),
          kpi(Icons.inventory_2, 'Material', '${List.from(o['material'] ?? []).length}', List.from(o['low_stock'] ?? []).isEmpty ? L.t('आज की entries') : '${List.from(o['low_stock']).length} जगह stock कम', Brand.warn, () => open(const MaterialsPage(canWrite: false))),
          kpi(Icons.currency_rupee, L.t('ख़र्च आज'), inr(money['expense_today']), 'इस महीने ${inr(money['expense_month'])}', Brand.err, () => go(3)),
          kpi(Icons.room_service, 'Visitors', '${vis['n'] ?? 0}', (vis['waiting'] ?? 0) > 0 ? '${vis['waiting']} इंतज़ार में' : L.t('आज आए'), const Color(0xFF7A3FB0), () => open(const ReceptionPage())),
        ]),
        const SizedBox(height: 10),
        Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: _gold, width: 1.5)), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(L.t('✨ सिर्फ़ ज़रूरी बातें'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
          if (imp.isEmpty) Padding(padding: EdgeInsets.all(8), child: Text(L.t('सब ठीक चल रहा है ✓'))),
          for (final x in imp) ListTile(dense: true, contentPadding: EdgeInsets.zero, leading: Icon(const {'approval': Icons.inbox, 'meeting': Icons.event, 'visitor': Icons.room_service, 'stock': Icons.inventory, 'task': Icons.alarm, 'site': Icons.cloud}[x['icon']] ?? Icons.info_outline, color: Brand.orange),
            title: Text('${x['text']}', style: const TextStyle(fontWeight: FontWeight.w600)), trailing: const Icon(Icons.chevron_right),
            onTap: () { final l = '${x['link']}'; if (l.contains('approval')) { open(const ApprovalsPage()); } else if (l.contains('meeting')) { open(const MeetingsPage()); } else if (l.contains('reception')) { open(const ReceptionPage()); } else if (l.contains('task')) { open(const TasksPage()); } else if (l.contains('material')) { open(const MaterialsPage(canWrite: false)); } }),
        ]))),
        const SizedBox(height: 10),
        Section(L.t('आज की meetings'), action: L.t('सब'), onAction: () => open(const MeetingsPage())),
        Card(child: Column(children: [
          if (meets.isEmpty) ListTile(title: Text(L.t('आज कोई meeting नहीं'))),
          for (final m in meets) ListTile(leading: Text(hhmm(m['start_at']), style: const TextStyle(fontWeight: FontWeight.w800)), title: Text('${m['title']}'), trailing: chip(m['status'] == 'requested' ? 'pending' : m['kind'] == 'busy' ? 'busy' : 'approved')),
          if ((o['pending_meetings'] ?? 0) > 0) Padding(padding: const EdgeInsets.all(8), child: FilledButton(onPressed: () => open(const MeetingsPage()), child: Text('${o['pending_meetings']} request का जवाब दें'))),
        ])),
        if (photos.isNotEmpty) ...[const SizedBox(height: 10), Section(L.t('Sites की ताज़ा photos')),
          SizedBox(height: 150, child: ListView(scrollDirection: Axis.horizontal, children: [for (final p in photos) Padding(padding: const EdgeInsets.only(right: 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(Api.I.fileUrl(List.from(p['photo_ids']).first), width: 200, height: 120, fit: BoxFit.cover)), Text('${p['site']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12))]))]))],
        if (cel.isNotEmpty) ...[const SizedBox(height: 10), Section(L.t('आज के ख़ास दिन')),
          Card(child: Column(children: [for (final x in cel) ListTile(leading: Text(x['kind'] == 'birthday' ? '🎂' : '🎉', style: const TextStyle(fontSize: 24)), title: Text('${x['name']}'), subtitle: Text(x['kind'] == 'birthday' ? L.t('जन्मदिन') : 'Work anniversary'),
            trailing: x['phone'] == null ? null : IconButton(icon: const Icon(Icons.chat, color: Brand.ok), onPressed: () => launchUrl(Uri.parse('https://wa.me/91${x['phone'].toString().replaceAll(RegExp(r'\D'), '').substring(x['phone'].toString().replaceAll(RegExp(r'\D'), '').length - 10)}?text=${Uri.encodeComponent('${x['name']} जी, ${x['kind'] == 'birthday' ? 'जन्मदिन की हार्दिक शुभकामनाएँ! 🎂' : 'Shree Deshik Infra के साथ एक और साल पूरा होने पर बधाई! 🎉'}')}'), mode: LaunchMode.externalApplication)))]))],
        const SizedBox(height: 20),
      ])))),
    ]);
  });
}

/// (88) Meetings: my day, requests to answer, request / book with free slots only.
class MeetingsPage extends StatefulWidget { const MeetingsPage({super.key}); @override State<MeetingsPage> createState() => _MeetState(); }
class _MeetState extends State<MeetingsPage> {
  int k = 0; List hosts = []; int? me;
  @override void initState() { super.initState(); Api.I.get('/meetings/hosts').then((v) { if (mounted) setState(() => hosts = List.from(v)); }).catchError((_) {}); Api.I.get('/auth/me').then((v) { if (mounted) setState(() => me = v['user_id']); }).catchError((_) {}); }
  bool get amHost => hosts.any((h) => h['id'] == me);
  Future<void> decide(Map m, String d, [Map<String, dynamic> extra = const {}]) async {
    try { final r = await Api.I.post('/meetings/${m['id']}/decide', {'decision': d, ...extra}); if (!mounted) return; toast(context, 'Done ✓');
      if (r['whatsapp_url'] != null) { final send = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(L.t('Visitor को WhatsApp पर समय भेजें?')), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(L.t('नहीं'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('भेजें')))])); if (send == true) await launchUrl(Uri.parse(r['whatsapp_url']), mode: LaunchMode.externalApplication); }
      setState(() => k++);
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> pickTime(Map m) async { final s = await Navigator.push<String>(context, MaterialPageRoute(builder: (_) => SlotPicker(host: m['host_user_id'], minutes: DateTime.parse(m['end_at']).difference(DateTime.parse(m['start_at'])).inMinutes))); if (s != null) await decide(m, 'reschedule', {'start_at': s}); }
  @override Widget build(BuildContext c) => DefaultTabController(length: 3, child: Scaffold(
    appBar: AppBar(title: const Text('Meetings'), bottom: TabBar(tabs: [Tab(text: L.t('आने वाली')), Tab(text: L.t('जवाब बाकी')), Tab(text: L.t('मेरी requests'))])),
    floatingActionButton: FloatingActionButton.extended(onPressed: () async { final ok = await Navigator.push(c, MaterialPageRoute(builder: (_) => MeetingFormPage(hosts: hosts, me: me))); if (ok == true) setState(() => k++); }, icon: const Icon(Icons.event_available), label: Text(amHost ? L.t('नई meeting') : 'Request')),
    body: TabBarView(children: [for (final q in ['/meetings?from=${ymd(DateTime.now())}&status=requested,approved&view=all', '/meetings?status=requested&view=all', '/meetings?view=mine'])
      Loader<List>(key: ValueKey('$q$k'), load: () async => List.from(await Api.I.get(q)), builder: (c, d, reload) => d.isEmpty ? ListView(children: [SizedBox(height: 100), Center(child: Text(L.t('कोई meeting नहीं')))]) : ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
        for (final m in d) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Text('${dmy(m['start_at'])}  ${hhmm(m['start_at'])}–${hhmm(m['end_at'])}', style: const TextStyle(fontWeight: FontWeight.w800)), const Spacer(), chip(m['status'] == 'requested' ? 'pending' : '${m['status']}')]),
          const SizedBox(height: 4), Text(m['kind'] == 'busy' ? '⛔ Busy – ${m['title']}' : '${m['title']}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
          Text('Sir: ${(m['host_name'] ?? '').toString().trim()} · Request: ${(m['requested_by_name'] ?? '').toString().trim()}${m['priority'] != 'normal' ? ' · ${m['priority'] == 'very_important' ? 'बहुत ज़रूरी' : 'ज़रूरी'}' : ''}', style: const TextStyle(fontSize: 12)),
          if (m['decision_note'] != null) Text('${m['decision_note']}', style: const TextStyle(fontSize: 12, fontStyle: FontStyle.italic)),
          if (m['host_user_id'] == me) Wrap(spacing: 6, children: [
            if (m['status'] == 'requested') FilledButton(onPressed: () => decide(m, 'approve'), child: const Text('Approve ✓')),
            if (['requested', 'approved'].contains(m['status']) && m['kind'] == 'meeting') OutlinedButton(onPressed: () => pickTime(m), child: Text(L.t('दूसरा समय'))),
            if (m['status'] == 'requested') OutlinedButton(onPressed: () async { final to = await showModalBottomSheet<int>(context: c, builder: (s) => ListView(children: [for (final h in hosts) if (h['id'] != me) ListTile(title: Text('${h['name']}'), onTap: () => Navigator.pop(s, h['id'] as int))])); if (to != null) decide(m, 'redirect', {'redirect_to_user': to}); }, child: Text(L.t('किसी और को'))),
            if (m['status'] == 'requested') TextButton(onPressed: () => decide(m, 'decline'), child: Text(L.t('मना'))),
            if (m['status'] == 'approved') TextButton(onPressed: () => decide(m, 'cancel'), child: const Text('Cancel')),
          ]),
        ])))]))])));
}

class SlotPicker extends StatefulWidget { final int host; final int minutes; const SlotPicker({super.key, required this.host, required this.minutes}); @override State<SlotPicker> createState() => _SlotState(); }
class _SlotState extends State<SlotPicker> {
  DateTime day = DateTime.now();
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('ख़ाली समय चुनें'))), body: Column(children: [
    SizedBox(height: 70, child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(8), children: [for (var i = 0; i < 14; i++) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(
      label: Text(dmy(ymd(DateTime.now().add(Duration(days: i)))).split(' ').take(2).join(' ')), selected: ymd(day) == ymd(DateTime.now().add(Duration(days: i))), onSelected: (_) => setState(() => day = DateTime.now().add(Duration(days: i)))))])),
    Expanded(child: Loader<Map>(key: ValueKey(ymd(day)), load: () async => Map.from(await Api.I.get('/meetings/slots?host=${widget.host}&date=${ymd(day)}&minutes=${widget.minutes}')), builder: (c, s, _) {
      final free = List.from(s['free'] ?? []); final busy = List.from(s['busy'] ?? []);
      return ListView(padding: const EdgeInsets.all(12), children: [
        if (busy.isNotEmpty) Text('Book: ${busy.map((b) => '${hhmm(b['start_at'])}–${hhmm(b['end_at'])}').join(', ')}', style: const TextStyle(fontSize: 12)),
        const SizedBox(height: 8),
        if (free.isEmpty) Text(L.t('इस दिन कोई समय ख़ाली नहीं')),
        Wrap(spacing: 8, runSpacing: 8, children: [for (final f in free) ActionChip(label: Text(hhmm(f)), onPressed: () => Navigator.pop(c, '$f'))]),
      ]);
    })),
  ]));
}

class MeetingFormPage extends StatefulWidget { final List hosts; final int? me; const MeetingFormPage({super.key, required this.hosts, this.me}); @override State<MeetingFormPage> createState() => _MFState(); }
class _MFState extends State<MeetingFormPage> {
  int? host; String purpose = 'client', priority = 'normal'; int minutes = 30; String? start; bool busyBlock = false, saving = false;
  final name = TextEditingController(), phone = TextEditingController(), company = TextEditingController(), note = TextEditingController();
  @override void initState() { super.initState(); host = widget.hosts.isNotEmpty ? widget.hosts.first['id'] as int : widget.me; }
  bool get amHost => widget.hosts.any((h) => h['id'] == widget.me);
  Future<void> save() async {
    if (start == null) { toast(context, L.t('समय चुनें'), error: true); return; }
    setState(() => saving = true);
    try {
      final r = await Api.I.post('/meetings', {'host_user_id': busyBlock ? widget.me : host, 'kind': busyBlock ? 'busy' : 'meeting', 'start_at': start, 'minutes': minutes, if (!busyBlock) 'purpose': purpose, 'priority': priority,
        if (name.text.trim().isNotEmpty) (busyBlock ? 'title' : 'visitor_name'): name.text.trim(), if (phone.text.trim().isNotEmpty) 'visitor_phone': phone.text.trim(), if (company.text.trim().isNotEmpty) 'visitor_company': company.text.trim(), if (note.text.trim().isNotEmpty) 'note': note.text.trim()});
      if (mounted) { toast(context, r['status'] == 'approved' ? 'Meeting fix ✓' : L.t('Request भेज दी ✓')); Navigator.pop(context, true); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => saving = false); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(amHost ? L.t('नई meeting / busy') : 'Meeting request')), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    if (amHost) SwitchListTile(contentPadding: EdgeInsets.zero, value: busyBlock, onChanged: (v) => setState(() { busyBlock = v; start = null; }), title: Text(L.t('मैं busy रहूँगा (कोई meeting न लगे)'))),
    if (!busyBlock && widget.hosts.isNotEmpty) DropdownButtonFormField<int>(value: host, decoration: InputDecoration(labelText: L.t('किससे मिलना है')), items: [for (final h in widget.hosts) DropdownMenuItem(value: h['id'] as int, child: Text('${h['name'] ?? h['email']}'))], onChanged: (v) => setState(() { host = v; start = null; })),
    const SizedBox(height: 10),
    TextField(controller: name, decoration: InputDecoration(labelText: busyBlock ? L.t('कारण (जैसे Site visit)') : L.t('Visitor का नाम'), suffixIcon: MicButton(controller: name))),
    if (!busyBlock) ...[const SizedBox(height: 10), TextField(controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: L.t('Mobile (WhatsApp पर समय भेजने के लिए)'))),
      const SizedBox(height: 10), TextField(controller: company, decoration: const InputDecoration(labelText: 'Company')),
      const SizedBox(height: 10), Wrap(spacing: 6, runSpacing: 6, children: [for (final e in _purposes.entries) ChoiceChip(label: Text(e.value), selected: purpose == e.key, onSelected: (_) => setState(() => purpose = e.key))]),
      const SizedBox(height: 10), Wrap(spacing: 6, children: [for (final e in {'normal': L.t('सामान्य'), 'important': L.t('ज़रूरी'), 'very_important': L.t('बहुत ज़रूरी')}.entries) ChoiceChip(label: Text(e.value), selected: priority == e.key, onSelected: (_) => setState(() => priority = e.key))])],
    const SizedBox(height: 10), Wrap(spacing: 6, children: [for (final m in [15, 30, 45, 60, 90, 120]) ChoiceChip(label: Text('$m मिनट'), selected: minutes == m, onSelected: (_) => setState(() { minutes = m; start = null; }))]),
    const SizedBox(height: 10),
    OutlinedButton.icon(onPressed: () async { final s = await Navigator.push<String>(c, MaterialPageRoute(builder: (_) => SlotPicker(host: (busyBlock ? widget.me : host) ?? 0, minutes: minutes))); if (s != null) setState(() => start = s); }, icon: const Icon(Icons.schedule),
      label: Text(start == null ? L.t('ख़ाली समय चुनें') : '${dmy(start)}  ${hhmm(start)}')),
    if (!busyBlock) ...[const SizedBox(height: 10), TextField(controller: note, maxLines: 2, decoration: InputDecoration(labelText: L.t('छोटी जानकारी'), suffixIcon: MicButton(controller: note)))],
    const SizedBox(height: 16), FilledButton.icon(onPressed: saving ? null : save, icon: const Icon(Icons.send), label: Text(busyBlock ? 'Save' : (amHost ? L.t('Meeting fix करें') : L.t('Request भेजें')))),
  ]))]));
}

/// (87) Reception: visitor entry (phone lookup, photo), today's list, Sir's answer, check-out.
class ReceptionPage extends StatefulWidget { const ReceptionPage({super.key}); @override State<ReceptionPage> createState() => _RecState(); }
class _RecState extends State<ReceptionPage> {
  int k = 0; List hosts = []; int? me;
  @override void initState() { super.initState(); Api.I.get('/meetings/hosts').then((v) { if (mounted) setState(() => hosts = List.from(v)); }).catchError((_) {}); Api.I.get('/auth/me').then((v) { if (mounted) setState(() => me = v['user_id']); }).catchError((_) {}); }
  Future<void> act(Map v, String a, [Map<String, dynamic> extra = const {}]) async { try { await Api.I.post('/visits/${v['id']}/respond', {'action': a, ...extra}); if (mounted) setState(() => k++); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Reception – आज के visitors'))),
    floatingActionButton: FloatingActionButton.extended(onPressed: () async { final ok = await Navigator.push(c, MaterialPageRoute(builder: (_) => VisitorEntryPage(hosts: hosts))); if (ok == true) setState(() => k++); }, icon: const Icon(Icons.person_add), label: const Text('Visitor entry')),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/visits?all=1')), builder: (c, d, reload) => d.isEmpty ? ListView(children: [SizedBox(height: 100), Center(child: Text(L.t('आज अभी कोई visitor नहीं')))]) : ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
      for (final v in d) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Avatar(name: '${v['name']}', url: v['photo'] == null ? null : Api.I.fileUrl(v['photo']), size: 46), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${v['blacklisted'] == true ? '⛔ ' : ''}${v['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
            Text('${v['company'] ?? ''} · ${_purposes[v['purpose']] ?? ''} · ${hhmm(v['created_at'])}', style: const TextStyle(fontSize: 12)), Text('किससे: ${(v['host_name'] ?? '').toString().trim()}${v['redirect_name'] != null ? ' → ${v['redirect_name']}' : ''}', style: const TextStyle(fontSize: 12))])),
          chip(const {'waiting': 'pending', 'wait': 'pending', 'send_in': 'approved', 'in_meeting': 'approved', 'declined': 'rejected', 'redirected': 'submitted', 'left': 'completed'}[v['status']] ?? '${v['status']}')]),
        Text({'waiting': L.t('Sir को बताया – जवाब का इंतज़ार'), 'send_in': L.t('✅ अंदर भेजो'), 'wait': L.t('⏳ 10 मिनट रुकवाओ'), 'redirected': L.t('👤 किसी और से मिलवाओ'), 'declined': L.t('❌ आज नहीं, कल बुलाओ'), 'in_meeting': L.t('Meeting में'), 'left': L.t('चले गए')}[v['status']] ?? '', style: const TextStyle(fontWeight: FontWeight.w700, color: Brand.orange)),
        Wrap(spacing: 6, children: [
          if ((v['host_user_id'] == me) && ['waiting', 'wait'].contains(v['status'])) ...[FilledButton(onPressed: () => act(v, 'send_in'), child: Text(L.t('अंदर भेजो'))), OutlinedButton(onPressed: () => act(v, 'wait', {'note': L.t('10 मिनट')}), child: Text(L.t('10 मिनट'))),
            OutlinedButton(onPressed: () async { final to = await showModalBottomSheet<int>(context: c, builder: (s) => ListView(children: [for (final h in hosts) if (h['id'] != me) ListTile(title: Text('${h['name']}'), onTap: () => Navigator.pop(s, h['id'] as int))])); if (to != null) act(v, 'redirected', {'redirect_to_user': to}); }, child: Text(L.t('किसी और से'))),
            TextButton(onPressed: () => act(v, 'declined', {'note': L.t('कल बुलाएँ')}), child: Text(L.t('आज नहीं')))],
          if (v['status'] != 'left') TextButton.icon(onPressed: () => act(v, 'left'), icon: const Icon(Icons.logout), label: const Text('Check-out')),
          if (v['phone'] != null) IconButton(icon: const Icon(Icons.call, color: Brand.ok), onPressed: () => launchUrl(Uri.parse('tel:${v['phone']}'))),
        ]),
      ])))])));
}

class VisitorEntryPage extends StatefulWidget { final List hosts; const VisitorEntryPage({super.key, required this.hosts}); @override State<VisitorEntryPage> createState() => _VEState(); }
class _VEState extends State<VisitorEntryPage> {
  final phone = TextEditingController(), name = TextEditingController(), company = TextEditingController(), vehicle = TextEditingController();
  int? host; String purpose = 'client'; int people = 1; String? photo; Map? old; bool busy = false;
  @override void initState() { super.initState(); if (widget.hosts.isNotEmpty) host = widget.hosts.first['id'] as int; }
  Future<void> lookup(String v) async {
    final d = v.replaceAll(RegExp(r'\D'), ''); if (d.length < 10) { setState(() => old = null); return; }
    try { final r = await Api.I.get('/visitors/lookup?phone=$d'); if (!mounted) return; setState(() { old = r == null ? null : Map.from(r); if (old != null) { name.text = '${old!['name']}'; company.text = '${old!['company'] ?? ''}'; photo ??= old!['photo_file_id']; } }); } catch (_) {}
  }
  Future<void> save() async {
    if (name.text.trim().isEmpty || host == null) { toast(context, L.t('नाम और किससे मिलना है, भरें'), error: true); return; }
    setState(() => busy = true);
    try {
      final r = await Api.I.post('/visits', {'name': name.text.trim(), if (phone.text.trim().isNotEmpty) 'phone': phone.text.trim(), if (company.text.trim().isNotEmpty) 'company': company.text.trim(), 'host_user_id': host, 'purpose': purpose, 'people_count': people, if (vehicle.text.trim().isNotEmpty) 'vehicle_no': vehicle.text.trim(), if (photo != null) 'photo_file_id': photo});
      if (mounted) { toast(context, r['blacklisted'] == true ? L.t('⛔ यह व्यक्ति blacklist में है!') : L.t('Entry हो गई – Sir को सूचना गई ✓'), error: r['blacklisted'] == true); Navigator.pop(context, true); }
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Visitor entry')), body: ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Center(child: InkWell(onTap: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, preferredCameraDevice: CameraDevice.rear, imageQuality: 60, maxWidth: 900); if (x == null) return;
        try { final f = await Api.I.upload('/me/files?purpose=document', File(x.path)); setState(() => photo = f['id']); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } },
      child: Column(children: [Avatar(name: name.text.isEmpty ? '?' : name.text, url: photo == null ? null : Api.I.fileUrl(photo!), size: 90, ring: Brand.orange), Text(L.t('📸 Photo लें'))]))),
    if (old?['blacklisted'] == true) Card(color: Brand.err.withValues(alpha: .15), child: Padding(padding: const EdgeInsets.all(10), child: Text('⛔ BLACKLIST: ${old!['blacklist_reason'] ?? ''}', style: const TextStyle(color: Brand.err, fontWeight: FontWeight.w800)))),
    if (old != null && old?['blacklisted'] != true) Card(child: Padding(padding: const EdgeInsets.all(10), child: Text('पुराने visitor ✓ – ${old!['visits_count']} बार आ चुके'))),
    const SizedBox(height: 10),
    TextField(controller: phone, keyboardType: TextInputType.phone, onChanged: lookup, decoration: InputDecoration(labelText: L.t('Mobile (पुराना हो तो नाम अपने-आप)'))),
    const SizedBox(height: 10), TextField(controller: name, decoration: InputDecoration(labelText: L.t('नाम *'), suffixIcon: MicButton(controller: name))),
    const SizedBox(height: 10), TextField(controller: company, decoration: InputDecoration(labelText: L.t('कहाँ से (company / गाँव)'))),
    const SizedBox(height: 10), DropdownButtonFormField<int>(value: host, decoration: InputDecoration(labelText: L.t('किससे मिलना है *')), items: [for (final h in widget.hosts) DropdownMenuItem(value: h['id'] as int, child: Text('${h['name'] ?? h['email']}'))], onChanged: (v) => setState(() => host = v)),
    const SizedBox(height: 10), Wrap(spacing: 6, runSpacing: 6, children: [for (final e in _purposes.entries) ChoiceChip(label: Text(e.value), selected: purpose == e.key, onSelected: (_) => setState(() => purpose = e.key))]),
    const SizedBox(height: 10), Row(children: [Text(L.t('कितने लोग: ')), IconButton(onPressed: people > 1 ? () => setState(() => people--) : null, icon: const Icon(Icons.remove_circle_outline)), Text('$people', style: const TextStyle(fontWeight: FontWeight.w800)), IconButton(onPressed: () => setState(() => people++), icon: const Icon(Icons.add_circle_outline))]),
    TextField(controller: vehicle, decoration: InputDecoration(labelText: L.t('गाड़ी नंबर (हो तो)'))),
    const SizedBox(height: 16), FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.send), label: Text(L.t('Entry करें – Sir को बताएँ'))),
  ]))]));
}
