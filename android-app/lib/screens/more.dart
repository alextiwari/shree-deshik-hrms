import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/location.dart';
import 'common.dart';
import 'login.dart';

class MoreScreen extends StatefulWidget { final String? start; const MoreScreen({super.key, this.start}); @override State<MoreScreen> createState() => _S(); }
class _S extends State<MoreScreen> {
  final player = AudioPlayer(); int k = 0;
  static const sections = {'profile': 'My profile', 'assets': 'My assets', 'tasks': 'My tasks', 'worklog': 'Daily work log', 'sounds': 'My sounds & reminders', 'notifications': 'Notifications'};
  @override void didUpdateWidget(MoreScreen o) { super.didUpdateWidget(o); if (widget.start != null && widget.start != o.start && sections.containsKey(widget.start)) WidgetsBinding.instance.addPostFrameCallback((_) => open(widget.start!)); }
  void open(String s) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(title: Text(sections[s]!)), body: _section(s))));
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Me')), body: ListView(children: [
    for (final e in sections.entries) ListTile(leading: Icon(const {'profile': Icons.badge_outlined, 'assets': Icons.laptop, 'tasks': Icons.task_alt, 'worklog': Icons.edit_note, 'sounds': Icons.music_note, 'notifications': Icons.notifications_none}[e.key]), title: Text(e.value), trailing: const Icon(Icons.chevron_right), onTap: () => open(e.key)),
    const Divider(), ListTile(leading: const Icon(Icons.logout, color: Colors.red), title: const Text('Log out'), onTap: () async { await Tracker.I.stop(); await Api.I.setToken(null); if (mounted) Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false); })]));

  Widget _section(String s) {
    switch (s) {
      case 'profile': return Loader<Map>(load: () async => Map.from(await Api.I.get('/me/profile')), builder: (c, p, reload) { final consent = p['gps_consent_at'] != null && p['gps_consent_revoked_at'] == null; return ListView(padding: const EdgeInsets.all(12), children: [
        for (final e in {'Employee ID': p['employee_code'], 'Designation': p['designation'], 'Department': p['department'], 'Site': p['site'], 'Manager': p['manager_name'], 'Shift': p['shift'], 'Joined': dmy(p['joining_date']), 'Mobile': p['phone'], 'Email': p['email'], 'Address': p['address'], 'Bank account': p['bank_account']}.entries) ListTile(dense: true, title: Text(e.key), trailing: Text('${e.value ?? '—'}')),
        SwitchListTile(title: const Text('Share location during work sessions'), subtitle: const Text('Only between punch-in and punch-out. You can withdraw anytime.'), value: consent, onChanged: (v) async { await Api.I.post('/me/gps-consent', {'granted': v}); if (!v) await Tracker.I.stop(); reload(); }),
        OutlinedButton(onPressed: () => _editProfile(c, p, reload), child: const Text('Update my contact details'))]); });
      case 'assets': return Loader<List>(load: () async => List.from(await Api.I.get('/me/assets')), builder: (c, d, reload) => ListView(children: [for (final a in d) ListTile(title: Text(a['name']), subtitle: Text('${a['asset_code']} · ${a['serial_no'] ?? a['imei'] ?? a['registration_no'] ?? ''}\nIssued ${dmy(a['issued_at'])}'), isThreeLine: true,
        trailing: a['acknowledged_at'] != null ? chip('acknowledged') : FilledButton.tonal(onPressed: () async { await Api.I.post('/me/assets/${a['assignment_id']}/acknowledge'); reload(); }, child: const Text('Acknowledge')))]));
      case 'tasks': return Loader<List>(load: () async => List.from(await Api.I.get('/me/tasks')), builder: (c, d, reload) => ListView(children: [for (final t in d) ListTile(title: Text(t['title']), subtitle: Text('${t['project'] ?? ''} · due ${dmy(t['due_date'])}'), trailing: chip(t['status']),
        onTap: ['open', 'reopened', 'in_progress'].contains(t['status']) ? () async { await Api.I.post('/me/tasks/${t['id']}/status', {'status': t['status'] == 'in_progress' ? 'submitted' : 'in_progress'}); reload(); } : null)]));
      case 'worklog': return Loader<List>(load: () async => List.from(await Api.I.get('/me/worklogs')), builder: (c, d, reload) => ListView(children: [
        ListTile(leading: const Icon(Icons.add), title: const Text('Add today’s work'), onTap: () => _addLog(c, reload)),
        for (final l in d) ListTile(title: Text(l['title']), subtitle: Text('${dmy(l['log_date'])} · ${l['activity_type'].toString().replaceAll('_', ' ')}${l['hours'] != null ? ' · ${l['hours']} h' : ''}'), trailing: chip(l['status']))]));
      case 'sounds': return Loader<Map>(load: () async => Map.from(await Api.I.get('/me/audio')), builder: (c, a, reload) { final lib = a['library'] as List; return ListView(padding: const EdgeInsets.all(8), children: [
        Padding(padding: const EdgeInsets.all(8), child: Text(a['note'], style: const TextStyle(fontSize: 12))),
        for (final e in a['events'] as List) ListTile(title: Text(e['event_key'].toString().replaceAll('_', ' ')), subtitle: Text(e['muted'] == true ? 'muted' : (lib.where((l) => l['id'] == e['clip_id']).map((l) => l['title']).firstOrNull ?? 'system default')),
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            if (e['clip_id'] != null) IconButton(icon: const Icon(Icons.play_arrow), onPressed: () { final f = lib.firstWhere((l) => l['id'] == e['clip_id']); player.play(UrlSource(Api.I.fileUrl(f['file_id']))); }),
            PopupMenuButton<int>(onSelected: (v) async { await Api.I.post('/me/audio/prefs', {'event_key': e['event_key'], 'clip_id': v > 0 ? v : null, 'enabled': v != -1}); reload(); }, itemBuilder: (_) => [const PopupMenuItem(value: 0, child: Text('Company default')), for (final l in lib.where((l) => l['category'] == e['event_key'] || l['category'] == 'custom_ringtone')) PopupMenuItem(value: l['id'] as int, child: Text(l['title'])), const PopupMenuItem(value: -1, child: Text('Mute'))])])),
        OutlinedButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.audio); if (r?.files.single.path == null) return; try { await Api.I.upload('/me/audio/clips', File(r!.files.single.path!), fields: {'title': r.files.single.name, 'category': 'custom_ringtone', 'source': 'employee_upload'}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, icon: const Icon(Icons.upload), label: const Text('Upload my ringtone / voice'))]); });
      default: return Loader<List>(load: () async => List.from(await Api.I.get('/me/notifications')), builder: (c, d, reload) => ListView(children: [for (final n in d) ListTile(tileColor: n['is_read'] == true ? null : Theme.of(c).colorScheme.primary.withOpacity(.06), title: Text(n['title']), subtitle: Text('${n['body'] ?? ''}\n${hhmm(n['created_at'])}'), isThreeLine: true)]));
    }
  }
  Future<void> _editProfile(BuildContext c, Map p, VoidCallback reload) async {
    final fields = (p['self_editable_fields'] as List).where((f) => f != 'photo_file_id').toList(); final ctl = {for (final f in fields) f: TextEditingController(text: p[f]?.toString() ?? '')};
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      for (final f in fields) Padding(padding: const EdgeInsets.only(bottom: 8), child: TextField(controller: ctl[f], decoration: InputDecoration(labelText: f.toString().replaceAll('_', ' ')))),
      FilledButton(onPressed: () async { try { await Api.I.patch('/me/profile', {for (final f in fields) f: ctl[f]!.text}); if (c.mounted) Navigator.pop(c); reload(); } catch (e) { toast(c, e.toString(), error: true); } }, child: const Text('Save'))])));
  }
  Future<void> _addLog(BuildContext c, VoidCallback reload) async {
    final title = TextEditingController(), hours = TextEditingController(), km = TextEditingController(), ach = TextEditingController(); String type = 'site_visit';
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      DropdownButtonFormField<String>(value: type, items: [for (final t in ['site_visit', 'client_meeting', 'vendor_meeting', 'purchase', 'travel', 'office_work', 'other']) DropdownMenuItem(value: t, child: Text(t.replaceAll('_', ' ')))], onChanged: (v) => set(() => type = v!)),
      TextField(controller: title, decoration: const InputDecoration(labelText: 'What did you do?')), TextField(controller: hours, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Hours')),
      TextField(controller: km, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Km travelled')), TextField(controller: ach, decoration: const InputDecoration(labelText: 'Achievement')), const SizedBox(height: 10),
      FilledButton(onPressed: () async { try { await Api.I.post('/me/worklogs', {'log_date': ymd(DateTime.now()), 'activity_type': type, 'title': title.text, 'hours': double.tryParse(hours.text), 'km_travelled': double.tryParse(km.text), 'achievements': ach.text}..removeWhere((k, v) => v == null)); if (c.mounted) Navigator.pop(c); reload(); } catch (e) { toast(c, e.toString(), error: true); } }, child: const Text('Save'))]))));
  }
}
