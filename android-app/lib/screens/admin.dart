import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'birthdays.dart';
import 'campaigns.dart';
import 'ratings.dart';
import 'overtime.dart';
import 'common.dart';
import 'tasks.dart';
import 'owner.dart';
import 'sitework.dart';
import 'vastu.dart';
import '../core/lang.dart';

/// (66) Admin section in the mobile app – shown to Super Admin, Admin/Manager, Founder, Director, Accountant, Supervisors.
/// [phoneOnly]: the full version already has every office page, so only what needs the phone itself stays here.
/// Everyone sees only what their rights allow (the server checks every call).
class AdminScreen extends StatefulWidget { final List perms; final bool phoneOnly; final VoidCallback? onSales; const AdminScreen({super.key, required this.perms, this.phoneOnly = false, this.onSales}); @override State<AdminScreen> createState() => _S(); }
class _S extends State<AdminScreen> {
  bool can(String p) => widget.perms.contains('*') || widget.perms.contains(p);
  @override Widget build(BuildContext c) {
    // (icon, name, colour, screen, website menu link) – a link the Admin hid for this person on the website (Customize menu) is hidden here too
    final all = <(IconData, String, Color, Widget, String)>[
      if (can('attendance.read')) (Icons.groups_2_outlined, L.t('Today’s team'), Brand.ok, const TeamToday(), '/team/'),
      (Icons.supervisor_account_outlined, L.t('My Team'), Brand.navy2, const MyTeamPage(), '/team/'),
      (Icons.task_alt, L.t('Tasks'), Brand.orange, const TasksPage(), '/tasks/'),
      if (can('approvals.act') || can('tasks.manage') || can('attendance.read')) (Icons.more_time, L.t('Overtime'), Brand.blue, const OvertimePage(team: true), '/overtime/'),
      if (can('tasks.manage') || can('approvals.act') || can('hr.lifecycle')) (Icons.star_outline, L.t('Monthly rating'), const Color(0xFFF5A623), const RatingsPage(team: true), '/ratings/'),
      if (can('meetings.request') || can('meetings.host')) (Icons.event_available, L.t('Meetings'), Brand.blue, const MeetingsPage(), '/meetings/'),
      if (can('visitors.manage') || can('meetings.host')) (Icons.room_service_outlined, L.t('Reception'), const Color(0xFF7A3FB0), const ReceptionPage(), '/reception/'),
      (Icons.construction, L.t('Site work'), Brand.warn, const SiteWorkPage(), '/sites/'),
      (Icons.inbox_outlined, L.t('Approvals'), Brand.orange, const ApprovalsPage(), '/approvals/'),
      if (can('materials.read')) (Icons.inventory_2_outlined, L.t('Material stock'), Brand.warn, MaterialsPage(canWrite: can('materials.write')), '/materials/'),
      if (can('gps.view')) (Icons.location_on_outlined, L.t('Live locations'), Brand.blue, const LivePage(), '/gps/'),
      if (can('crm.campaigns') || can('crm.leads.all')) (Icons.campaign_outlined, L.t('Marketing campaigns'), Brand.orange, const CampaignsPage(), '/crm/campaigns/'),
      if (can('employees.read')) (Icons.cake_outlined, L.t('Birthdays'), const Color(0xFFD9467A), const BirthdaysPage(), '/birthdays/'),
      if (can('employees.read')) (Icons.badge_outlined, L.t('Employees'), Brand.navy2, EmployeesPage(canAdd: can('employees.write'), canRights: can('roles.manage')), '/employees/'),
      if (can('vastu.compass')) (Icons.explore_outlined, L.t('Vastu Compass'), Brand.orange, VastuPage(canGrant: can('roles.manage')), ''),
      if (can('roles.manage')) (Icons.visibility_outlined, L.t('View as a role'), Brand.navy3, const RolePreviewPage(), ''),
    ];
    final tiles = [for (final t in all) if (widget.phoneOnly ? (t.$5.isEmpty || t.$5 == '/gps/' || t.$5 == '/sites/') : (t.$5.isEmpty || !myHidden.contains(t.$5))) (t.$1, t.$2, t.$3, t.$4)];
    return Scaffold(body: Column(children: [
      PageTitle(L.t(widget.phoneOnly ? 'Phone tools' : 'Admin'), sub: L.t(widget.phoneOnly ? 'Compass, live location, calling from this phone' : 'Dashboard, approvals, material, team')),
      Expanded(child: ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (!widget.phoneOnly && can('attendance.read')) const DashboardCards(),
        if (widget.onSales != null) Card(child: ListTile(leading: const IconBox(Icons.phone_in_talk_outlined, Brand.orange, size: 42), title: Text(L.t('Sales app (calls & follow-ups)'), style: const TextStyle(fontWeight: FontWeight.w700)), trailing: const Icon(Icons.chevron_right), onTap: widget.onSales)),
        const SizedBox(height: 14), if (!widget.phoneOnly) Section(L.t('Manage')),
        Card(child: Padding(padding: const EdgeInsets.fromLTRB(8, 14, 8, 10), child: AdaptiveGrid(children: [for (final t in tiles) InkWell(borderRadius: BorderRadius.circular(16), onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => t.$4)),
          child: Column(mainAxisSize: MainAxisSize.min, children: [IconBox(t.$1, t.$3, size: 50), const SizedBox(height: 7), Text(t.$2, textAlign: TextAlign.center, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600))]))]))),
      ]))]))]));
  }
}

/// Clickable KPI cards (same numbers as the web dashboard) → list of names with photo, time, selfie, phone.
class DashboardCards extends StatelessWidget {
  const DashboardCards({super.key});
  @override Widget build(BuildContext c) => Loader<List>(load: () async => [await Api.I.get('/dashboard'), await Api.I.get('/attendance/daily')], builder: (c, d, _) {
    final k = d[0] as Map; final rows = (d[1] as List).cast<Map>();
    List<Map> pick(String key) => switch (key) {
      'present' => rows.where((r) => r['punch_in_at'] != null && !['on_leave', 'holiday', 'weekly_off'].contains(r['status'])).toList(),
      'absent' => rows.where((r) => r['punch_in_at'] == null && !['on_leave', 'holiday', 'weekly_off', 'upcoming'].contains(r['status'])).toList(),
      'leave' => rows.where((r) => r['status'] == 'on_leave').toList(),
      'late' => rows.where((r) => (r['late_minutes'] ?? 0) > 0 && r['late_waived'] != true).toList(),
      'working' => rows.where((r) => r['currently_working'] == true).toList(),
      _ => rows };
    Widget card(String key, String label, dynamic v, Color col, IconData i) => Expanded(child: Card(child: InkWell(borderRadius: BorderRadius.circular(20), onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => PeopleList(title: label, rows: pick(key)))),
      child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(i, color: col, size: 20), const SizedBox(height: 6), Text('$v', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: col)), Text(label, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600))])))));
    return Column(children: [
      Row(children: [card('all', 'Total', k['total_employees'], Brand.navy2, Icons.groups), const SizedBox(width: 8), card('present', 'Present', k['present'], Brand.ok, Icons.how_to_reg), const SizedBox(width: 8), card('absent', 'Absent', k['absent'], Brand.err, Icons.person_off_outlined)]),
      const SizedBox(height: 8),
      Row(children: [card('leave', 'On leave', k['on_leave'], Brand.blue, Icons.flight_takeoff), const SizedBox(width: 8), card('late', 'Late', k['late'], Brand.warn, Icons.alarm), const SizedBox(width: 8), card('working', 'Working now', k['currently_working'], Brand.orange, Icons.engineering)]),
    ]);
  });
}

class _Photo extends StatelessWidget { final String? id; final String name; final double size; const _Photo(this.id, this.name, {this.size = 44}); @override Widget build(BuildContext c) => Avatar(name: name, url: id == null ? null : Api.I.fileUrl(id!), size: size, ring: Theme.of(c).colorScheme.outline); }
Future<void> _open(String url) async { try { await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication); } catch (_) {} }

class PeopleList extends StatelessWidget {
  final String title; final List<Map> rows; const PeopleList({super.key, required this.title, required this.rows});
  @override Widget build(BuildContext c) { final muted = Theme.of(c).colorScheme.onSurfaceVariant; return Scaffold(appBar: AppBar(title: Text('$title · ${rows.length}')), body: Constrained(child: ListView.separated(padding: const EdgeInsets.all(12), itemCount: rows.length, separatorBuilder: (_, __) => const SizedBox(height: 8), itemBuilder: (_, i) {
    final r = rows[i];
    return Card(child: Padding(padding: const EdgeInsets.all(12), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _Photo(r['photo_file_id'], '${r['name']}'), const SizedBox(width: 10),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${r['name']}'.trim(), style: const TextStyle(fontWeight: FontWeight.w800)), Text([r['employee_code'], r['designation'], r['in_site_name'] ?? r['site']].where((x) => x != null).join(' · '), style: TextStyle(fontSize: 12, color: muted)),
        const SizedBox(height: 4),
        if (r['punch_in_at'] != null) Text('In ${hhmm(r['punch_in_at'])}${r['currently_working'] == true ? ' · working' : ' · Out ${hhmm(r['punch_out_at'])}'}${(r['late_minutes'] ?? 0) > 0 ? ' · late ${r['late_minutes']}m' : ''}${(r['session_count'] ?? 0) > 1 ? ' · ${r['session_count']} punches' : ''}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
        if (r['in_within_geofence'] == false) Text('Outside site${r['in_distance_m'] != null ? ' · ${r['in_distance_m']} m' : ''}', style: const TextStyle(fontSize: 11.5, color: Brand.warn)),
        if (r['declaration'] != null) Text(r['declaration']['action'] == 'still_working' ? '⏳ still working' : '📝 ${r['declaration']['reason'] ?? ''}', style: TextStyle(fontSize: 11.5, color: muted)),
        Wrap(spacing: 4, children: [
          if (r['phone'] != null) TextButton.icon(onPressed: () => _open('tel:${r['phone']}'), icon: const Icon(Icons.call, size: 16), label: Text(L.t('Call'))),
          if (r['in_lat'] != null) TextButton.icon(onPressed: () => _open('https://www.google.com/maps?q=${r['in_lat']},${r['in_lng']}'), icon: const Icon(Icons.map_outlined, size: 16), label: Text(L.t('Map'))),
        ]),
      ])),
      if (r['in_selfie_file_id'] != null) ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(Api.I.fileUrl(r['in_selfie_file_id']), width: 52, height: 52, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox())),
    ])));
  }))); }
}

class TeamToday extends StatelessWidget {
  const TeamToday({super.key});
  @override Widget build(BuildContext c) => Scaffold(body: Loader<List>(load: () async => List.from(await Api.I.get('/attendance/daily')), builder: (c, d, _) => PeopleList(title: L.t('Today’s team'), rows: d.cast<Map>())));
}

class ApprovalsPage extends StatefulWidget { const ApprovalsPage({super.key}); @override State<ApprovalsPage> createState() => _ApprovalsState(); }
class _ApprovalsState extends State<ApprovalsPage> {
  int k = 0;
  Future<void> bulk(String decision, {List<int>? ids, bool all = false}) async {
    String? reason;
    if (decision != 'approve') { final ctl = TextEditingController(); final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(decision == 'close' ? L.t('Remove all waiting approvals?') : L.t('Reject?')), content: TextField(controller: ctl, decoration: InputDecoration(hintText: L.t('Reason (optional)'))), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Yes')))])); if (ok != true) return; reason = ctl.text.trim().isEmpty ? null : ctl.text.trim(); }
    try { final r = await Api.I.post('/approvals/bulk', {'decision': decision, if (all) 'all': true, if (ids != null) 'ids': ids, if (reason != null) 'comment': reason}); if (mounted) { toast(context, '${r['done']} ${decision == 'approve' ? 'approved ✓' : 'done'}${(r['failed'] as List).isNotEmpty ? ' · ${(r['failed'] as List).length} failed' : ''}'); setState(() => k++); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> decide(Map t, String decision) async {
    final ctl = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(decision == 'approve' ? 'Approve?' : 'Reject?'), content: TextField(controller: ctl, decoration: InputDecoration(hintText: decision == 'approve' ? 'Comment (optional)' : 'Reason')), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(decision == 'approve' ? 'Approve' : 'Reject'))]));
    if (ok != true) return;
    try { await Api.I.post('/approvals/${t['id']}/decide', {'decision': decision, 'comment': ctl.text}); if (mounted) { toast(context, decision == 'approve' ? 'Approved ✓' : 'Rejected'); setState(() => k++); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Approvals'))), body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/approvals/inbox')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(children: [
    if (d.isEmpty) Padding(padding: EdgeInsets.all(30), child: Text(L.t('Nothing waiting for you ✓'))),
    if (d.length > 1) Padding(padding: const EdgeInsets.only(bottom: 10), child: Row(children: [Expanded(child: FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.ok, minimumSize: const Size(0, 44)), onPressed: () async { final ok = await showDialog<bool>(context: c, builder: (s) => AlertDialog(content: Text('${L.t('Approve all')} (${d.length})?'), actions: [TextButton(onPressed: () => Navigator.pop(s, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(s, true), child: Text(L.t('Approve all')))])); if (ok == true) bulk('approve', all: true); }, icon: const Icon(Icons.done_all), label: Text('${L.t('Approve all')} (${d.length})'))),
      const SizedBox(width: 8), OutlinedButton.icon(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44), foregroundColor: Brand.err), onPressed: () => bulk('close', all: true), icon: const Icon(Icons.delete_sweep_outlined), label: Text(L.t('Clear all')))])),
    for (final t in d) Padding(padding: const EdgeInsets.only(bottom: 10), child: Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [IconBox(t['request_type'] == 'leave' ? Icons.flight_takeoff : t['request_type'] == 'expense' ? Icons.receipt_long : Icons.fact_check_outlined, Brand.orange, size: 40), const SizedBox(width: 10),
        Expanded(child: Text('${t['title'] ?? t['request_type']}', style: const TextStyle(fontWeight: FontWeight.w800)))]),
      if (t['summary'] is Map) Padding(padding: const EdgeInsets.only(top: 8), child: Text((t['summary'] as Map).entries.where((e) => e.value != null && '${e.value}'.isNotEmpty).map((e) => '${e.key.replaceAll('_', ' ')}: ${e.value}').join('\n'), style: const TextStyle(fontSize: 12.5))),
      const SizedBox(height: 10),
      Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () => decide(t, 'reject'), icon: const Icon(Icons.close, color: Brand.err), label: Text(L.t('Reject')))), const SizedBox(width: 8), Expanded(child: FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(0, 46)), onPressed: () => bulk('approve', ids: [t['id'] as int]), icon: const Icon(Icons.check), label: Text(L.t('Approve'))))]),
    ]))))]))])));
}

class LivePage extends StatelessWidget {
  const LivePage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Live locations'))), body: Loader<List>(load: () async => List.from(await Api.I.get('/gps/live')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Card(child: Column(children: [
    for (final r in d) ListTile(leading: CircleAvatar(radius: 6, backgroundColor: r['tracking'] == 'active' ? Brand.ok : Colors.grey), title: Text('${r['name']}'.trim(), style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text(r['latitude'] == null ? 'No location' : '${r['site'] ?? ''} · ${hhmm(r['recorded_at'])}${r['accuracy_m'] != null ? ' · ±${(r['accuracy_m'] as num).round()} m' : ''} · ${r['freshness']}'),
      trailing: r['latitude'] == null ? null : IconButton(icon: const Icon(Icons.map_outlined), onPressed: () => _open('https://www.google.com/maps?q=${r['latitude']},${r['longitude']}')))]))) ])));
}

class EmployeesPage extends StatefulWidget { final bool canAdd, canRights; const EmployeesPage({super.key, required this.canAdd, required this.canRights}); @override State<EmployeesPage> createState() => _EmpState(); }
class _EmpState extends State<EmployeesPage> {
  String q = ''; int k = 0;
  Future<void> add() async {
    final f = TextEditingController(), l = TextEditingController(), ph = TextEditingController(); String role = 'employee';
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Add employee'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 12),
      TextField(controller: f, decoration: InputDecoration(labelText: L.t('First name'))), const SizedBox(height: 8), TextField(controller: l, decoration: InputDecoration(labelText: L.t('Last name'))), const SizedBox(height: 8),
      TextField(controller: ph, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: L.t('Mobile'))), const SizedBox(height: 8),
      DropdownButtonFormField<String>(value: role, decoration: InputDecoration(labelText: L.t('Role')), items: [DropdownMenuItem(value: 'employee', child: Text(L.t('Employee'))), DropdownMenuItem(value: 'site_manager', child: Text(L.t('Supervisor'))), DropdownMenuItem(value: 'accountant', child: Text(L.t('Accountant')))], onChanged: (v) => set(() => role = v!)),
      const SizedBox(height: 14), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Add & create login')))]))));
    if (ok != true || f.text.trim().isEmpty) return;
    try {
      final e = await Api.I.post('/employees', {'first_name': f.text.trim(), 'last_name': l.text.trim(), 'phone': ph.text.trim(), 'joining_date': ymd(DateTime.now())});
      final r = await Api.I.post('/users/bulk-create', {'employee_ids': [e['id']], 'role_key': role}); final u = (r['users'] as List).isNotEmpty ? r['users'][0] : null;
      if (!mounted) return; setState(() => k++);
      if (u != null) await showDialog(context: context, builder: (c) => AlertDialog(title: Text(L.t('Login created')), content: SelectableText('Login ID: ${u['login']}\nTemporary password: ${u['temporary_password']}\n\nApp: ${Api.I.server}/download/SDI-Employee.apk'),
        actions: [if (ph.text.trim().isNotEmpty) TextButton.icon(onPressed: () => _open('https://wa.me/91${ph.text.replaceAll(RegExp(r'\D'), '').substring(ph.text.replaceAll(RegExp(r'\D'), '').length >= 10 ? ph.text.replaceAll(RegExp(r'\D'), '').length - 10 : 0)}?text=${Uri.encodeComponent('SDI HRMS app: ${Api.I.server}/download/SDI-Employee.apk\nLogin ID: ${u['login']}\nPassword: ${u['temporary_password']}')}'), icon: const Icon(Icons.send), label: const Text('WhatsApp')), FilledButton(onPressed: () => Navigator.pop(c), child: Text(L.t('Done')))]));
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Employees'))), floatingActionButton: widget.canAdd ? FloatingActionButton.extended(onPressed: add, icon: const Icon(Icons.person_add_alt), label: Text(L.t('Add'))) : null,
    body: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/employees'), widget.canRights ? await Api.I.get('/users') : []], builder: (c, d, _) {
      final users = {for (final u in d[1] as List) u['employee_id']: u};
      final list = (d[0] as List).where((e) => q.isEmpty || '${e['full_name']} ${e['employee_code']} ${e['phone'] ?? ''}'.toLowerCase().contains(q.toLowerCase())).toList();
      return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(children: [
        TextField(onChanged: (v) => setState(() => q = v), decoration: InputDecoration(prefixIcon: Icon(Icons.search), hintText: L.t('Search name, ID, phone'))), const SizedBox(height: 10),
        Card(child: Column(children: [for (final e in list) ListTile(leading: _Photo(e['photo_file_id'], '${e['full_name']}', size: 40), title: Text('${e['full_name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text([e['employee_code'], e['designation'], e['site']].where((x) => x != null).join(' · ')),
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            if (e['phone'] != null) IconButton(icon: const Icon(Icons.call_outlined), onPressed: () => _open('tel:${e['phone']}')),
            if (widget.canRights && users[e['id']] != null && users[e['id']]['role'] != 'super_admin') IconButton(tooltip: L.t('Rights'), icon: const Icon(Icons.toggle_on_outlined), onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => RightsPage(user: users[e['id']])))),
          ]))]))]))]);
    }));
}

/// (86) Per-person rights switches on mobile.
class RightsPage extends StatefulWidget { final Map user; const RightsPage({super.key, required this.user}); @override State<RightsPage> createState() => _RightsState(); }
class _RightsState extends State<RightsPage> {
  Map? d;
  @override void initState() { super.initState(); load(); }
  Future<void> load() async { try { final r = await Api.I.get('/users/${widget.user['id']}/permissions'); if (mounted) setState(() => d = r); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } }
  Future<void> set(String p, String mode) async { try { final r = await Api.I.post('/users/${widget.user['id']}/permissions', {'permission': p, 'mode': mode}); if (mounted) setState(() => d = r); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } }
  @override Widget build(BuildContext c) {
    final eff = Set<String>.from(d?['effective'] ?? []); final ov = {for (final o in (d?['overrides'] as List? ?? [])) o['permission']: o}; final all = (d?['all'] as Map?) ?? {};
    return Scaffold(appBar: AppBar(title: Text('Rights · ${widget.user['employee_name']?.toString().trim() ?? ''}')), body: d == null ? const Center(child: CircularProgressIndicator()) : ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Card(child: Column(children: [
      Padding(padding: const EdgeInsets.all(12), child: Text('Role: ${d!['role_name']}. Switch a right for this person only; long-press to go back to the role default.', style: const TextStyle(fontSize: 12.5))),
      for (final k in all.keys) ListTile(dense: true, title: Text('${all[k]}', style: const TextStyle(fontWeight: FontWeight.w600)), subtitle: Text(ov[k] == null ? 'role default' : ov[k]['mode'] == 'grant' ? 'given personally' : 'removed personally', style: const TextStyle(fontSize: 11)),
        onLongPress: ov[k] == null ? null : () => set(k, 'inherit'),
        trailing: Switch(value: eff.contains(k), activeColor: Brand.orange, onChanged: (v) => set(k, v ? 'grant' : 'revoke'))),
    ])))]));
  }
}

class MaterialsPage extends StatefulWidget { final bool canWrite; const MaterialsPage({super.key, required this.canWrite}); @override State<MaterialsPage> createState() => _MatState(); }
class _MatState extends State<MaterialsPage> {
  int k = 0;
  Future<void> entry(String kind, List sites, {int? site}) async {
    final mats = List.from(await Api.I.get('/m/materials')).where((m) => m['is_active'] == true).toList(); if (!mounted) return;
    int? mat, a = site, b; final qty = TextEditingController(), note = TextEditingController(), sup = TextEditingController(), rate = TextEditingController(), veh = TextEditingController(), drv = TextEditingController(); File? photo; bool busy = false;
    await showModalBottomSheet(context: context, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(const {'in': 'Material IN (purchase)', 'used': 'Material used at site', 'transfer': 'Send to another site'}[kind]!, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 12),
      DropdownButtonFormField<int>(value: mat, isExpanded: true, decoration: InputDecoration(labelText: L.t('Material')), items: [for (final m in mats) DropdownMenuItem(value: m['id'] as int, child: Text('${m['name']} (${m['unit']})'))], onChanged: (v) => set(() => mat = v)), const SizedBox(height: 8),
      DropdownButtonFormField<int>(value: a, isExpanded: true, decoration: InputDecoration(labelText: kind == 'transfer' ? 'From site' : 'Site'), items: [for (final s in sites) DropdownMenuItem(value: s['id'] as int, child: Text('${s['name']}'))], onChanged: (v) => set(() => a = v)), const SizedBox(height: 8),
      if (kind == 'transfer') ...[DropdownButtonFormField<int>(value: b, isExpanded: true, decoration: InputDecoration(labelText: L.t('To site')), items: [for (final s in sites) DropdownMenuItem(value: s['id'] as int, child: Text('${s['name']}'))], onChanged: (v) => set(() => b = v)), const SizedBox(height: 8),
        TextField(controller: veh, decoration: InputDecoration(labelText: L.t('Vehicle no.'))), const SizedBox(height: 8), TextField(controller: drv, decoration: InputDecoration(labelText: L.t('Driver'))), const SizedBox(height: 8)],
      TextField(controller: qty, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: L.t('Quantity'))), const SizedBox(height: 8),
      if (kind == 'in') ...[TextField(controller: sup, decoration: InputDecoration(labelText: L.t('Supplier'))), const SizedBox(height: 8), TextField(controller: rate, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Rate (₹ per unit)'))), const SizedBox(height: 8)],
      TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note'), suffixIcon: MicButton(controller: note))), const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1400); if (x != null) set(() => photo = File(x.path)); }, icon: const Icon(Icons.photo_camera), label: Text(photo == null ? (kind == 'in' ? 'Bill / material photo' : 'Photo') : 'Photo added ✓')),
      const SizedBox(height: 12),
      FilledButton(onPressed: busy ? null : () async { set(() => busy = true);
        try { String? pid; if (photo != null) pid = (await Api.I.upload('/materials/files', photo!))['id'];
          await Api.I.post('/materials/movements', {'kind': kind, 'material_id': mat, if (kind == 'transfer') ...{'from_site_id': a, 'to_site_id': b, 'vehicle_no': veh.text, 'driver_name': drv.text} else 'site_id': a, 'quantity': double.tryParse(qty.text), if (kind == 'in') ...{'supplier': sup.text, if (rate.text.isNotEmpty) 'rate': double.tryParse(rate.text), if (pid != null) 'bill_file_id': pid} else if (pid != null) 'photo_file_id': pid, 'note': note.text}..removeWhere((k, v) => v == null || v == ''));
          if (c.mounted) Navigator.pop(c); if (mounted) { toast(context, L.t('Saved · Founder, Director, Admin, Manager & Accountant notified')); setState(() => k++); }
        } catch (e) { set(() => busy = false); if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(busy ? 'Saving…' : 'Save'))])))));
  }
  Future<void> receive(Map m) async {
    final q = TextEditingController(text: '${num.parse('${m['quantity']}')}'), note = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text('Receive ${m['material']}'), content: Column(mainAxisSize: MainAxisSize.min, children: [Text('${m['from_site']} → ${m['to_site']}'), TextField(controller: q, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Quantity received'))), TextField(controller: note, decoration: InputDecoration(labelText: L.t('Note (if less)'), suffixIcon: MicButton(controller: note)))]),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Received')))]));
    if (ok != true) return;
    try { await Api.I.post('/materials/movements/${m['id']}/receive', {'received_qty': double.tryParse(q.text), if (note.text.isNotEmpty) 'received_note': note.text}); if (mounted) { toast(context, L.t('Stock updated ✓')); setState(() => k++); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) { final muted = Theme.of(c).colorScheme.onSurfaceVariant; return Scaffold(appBar: AppBar(title: Text(L.t('Material stock'))),
    body: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/materials/stock'), await Api.I.get('/materials/movements?status=in_transit'), await Api.I.get('/materials/movements')], builder: (c, d, _) {
      final sites = d[0] as List; final transit = d[1] as List; final recent = (d[2] as List).take(15);
      return ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (widget.canWrite) Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () => entry('in', sites), icon: const Icon(Icons.add_box_outlined), label: const Text('IN'))), const SizedBox(width: 6),
          Expanded(child: OutlinedButton.icon(onPressed: () => entry('used', sites), icon: const Icon(Icons.construction), label: Text(L.t('Used')))), const SizedBox(width: 6),
          Expanded(child: FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(0, 46)), onPressed: () => entry('transfer', sites), icon: const Icon(Icons.swap_horiz), label: Text(L.t('Send'))))]),
        if (transit.isNotEmpty) ...[const SizedBox(height: 14), Section(L.t('Waiting to be received')), Card(child: Column(children: [for (final m in transit) ListTile(leading: const IconBox(Icons.local_shipping_outlined, Brand.blue, size: 40),
          title: Text('${num.parse('${m['quantity']}')} ${m['unit']} ${m['material']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${m['from_site']} → ${m['to_site']}${m['vehicle_no'] != null ? ' · ${m['vehicle_no']}' : ''}'),
          trailing: widget.canWrite ? FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 38)), onPressed: () => receive(m), child: Text(L.t('Receive'))) : null)]))],
        const SizedBox(height: 14), Section(L.t('Stock at each site')),
        for (final s in sites) Padding(padding: const EdgeInsets.only(bottom: 10), child: Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [const Icon(Icons.location_on_outlined, size: 18, color: Brand.orange), const SizedBox(width: 6), Expanded(child: Text('${s['name']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))), if ((s['low_count'] ?? 0) > 0) chip('${s['low_count']} low', icon: Icons.warning_amber)]),
          const SizedBox(height: 6),
          if ((s['items'] as List).isEmpty) Text(L.t('No material'), style: TextStyle(color: muted, fontSize: 12.5)),
          for (final i in s['items'] as List) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [Expanded(child: Text('${i['name']}')), Text('${NumberFormat('#,##0.###', 'en_IN').format(i['qty'])} ${i['unit']}', style: TextStyle(fontWeight: FontWeight.w800, color: i['low'] == true ? Brand.err : null))])),
        ])))),
        const SizedBox(height: 6), Section(L.t('Recent entries')),
        Card(child: Column(children: [for (final m in recent) ListTile(dense: true, title: Text('${m['kind'].toString().toUpperCase()} · ${num.parse('${m['quantity']}')} ${m['unit']} ${m['material']}', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text('${m['kind'] == 'transfer' ? '${m['from_site']} → ${m['to_site']} · ${m['status']}' : m['site']} · ${dmy(m['movement_date'])}${m['created_by_name'] != null ? ' · ${m['created_by_name'].toString().trim()}' : ''}'))])),
      ]))]);
    })); }
}


/// Super Admin / Admin: see which screens a role gets in the app before giving it to people. Only the menus change –
/// data still comes with your own rights, and nothing is saved.
class RolePreviewPage extends StatelessWidget {
  const RolePreviewPage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('View as a role'))), body: Loader<List>(load: () async => List.from(await Api.I.get('/roles')), builder: (c, roles, _) => ListView(padding: const EdgeInsets.all(12), children: [
    Padding(padding: const EdgeInsets.all(8), child: Text(L.t('Choose a role to see the app with its menus. A bar on top takes you back to your own view.'), style: const TextStyle(fontSize: 13))),
    for (final r in roles) Card(child: ListTile(leading: const Icon(Icons.badge_outlined, color: Brand.orange), title: Text('${r['name'] ?? r['key']}'), subtitle: Text('${(r['permissions'] as List? ?? []).length} ${L.t('rights')} · ${r['user_count'] ?? 0} ${L.t('people')}'),
      trailing: const Icon(Icons.chevron_right), onTap: () { RolePreview.start('${r['name'] ?? r['key']}', List<String>.from((r['permissions'] as List? ?? []).map((x) => '$x'))); Navigator.of(c).popUntil((x) => x.isFirst); })),
  ])));
}
