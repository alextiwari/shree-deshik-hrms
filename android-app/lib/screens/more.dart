import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'shree.dart';
import '../core/voice.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api.dart';
import '../core/location.dart';
import '../core/reminders.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../core/updater.dart';
import 'common.dart';
import 'insurance.dart';
import 'login.dart';
import 'tasks.dart';
import 'extras.dart';
import 'permissions.dart';
import 'mydetails.dart';
import 'ratings.dart';
import 'overtime.dart';
import 'roster.dart';
import '../core/lang.dart';

class MoreScreen extends StatefulWidget { final String? start; const MoreScreen({super.key, this.start}); @override State<MoreScreen> createState() => _S(); }
class _S extends State<MoreScreen> {
  late final player = AudioPlayer(); int k = 0;
  static const sections = {'profile': 'My profile', 'documents': 'My documents', 'rules': 'Company rules', 'advance': 'Advance / loan', 'help': 'Help / complaint', 'assets': 'My assets', 'tasks': 'My tasks', 'worklog': 'Daily work log', 'sounds': 'Sounds & ringtones', 'notifications': 'Notifications'};
  @override void didUpdateWidget(MoreScreen o) { super.didUpdateWidget(o); if (widget.start != null && widget.start != o.start && sections.containsKey(widget.start)) WidgetsBinding.instance.addPostFrameCallback((_) => open(widget.start!)); }
  void open(String s) => const {'tasks', 'rules', 'advance', 'help'}.contains(s) ? Navigator.of(context).push(MaterialPageRoute(builder: (_) => s == 'tasks' ? const TasksPage() : s == 'rules' ? const RulesPage() : s == 'advance' ? const AdvancePage() : const HelpPage())) : Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(title: Text(sections[s]!)), body: Constrained(child: _section(s)))));
  bool fp = Session.I.fingerprintOn; bool bio = false;
  @override void initState() { super.initState(); Session.I.canUseBiometrics().then((v) { if (mounted) setState(() => bio = v); }); }

  Future<void> _changePhoto() async {
    bool gallery = true; try { gallery = (await Api.I.get('/me/attendance/today'))['allow_gallery_photo'] != false; } catch (_) {}
    if (!mounted) return; final x = await pickProfilePhoto(context, allowGallery: gallery); if (x == null) return;
    try { final f = await Api.I.upload('/me/photo', File(x.path)); await Session.I.cachePhoto(f['id']); if (mounted) { setState(() {}); toast(context, L.t('Profile photo updated ✓')); } } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> _changePassword() async {
    final a = TextEditingController(), b = TextEditingController(), cc = TextEditingController();
    await showModalBottomSheet(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Change password'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 4), Text(L.t('कम से कम 10 अक्षर – अक्षर और अंक दोनों'), style: TextStyle(fontSize: 12.5)), const SizedBox(height: 14),
      PasswordField(controller: a, label: 'Current password', action: TextInputAction.next), const SizedBox(height: 10),
      PasswordField(controller: b, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: cc, label: 'Confirm new password'), const SizedBox(height: 16),
      FilledButton(onPressed: () async {
        if (b.text != cc.text) { toast(c, L.t('New passwords do not match'), error: true); return; }
        try { await Api.I.post('/auth/change-password', {'current_password': a.text, 'new_password': b.text}); if (c.mounted) { Navigator.pop(c); toast(context, L.t('Password changed ✓')); } } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Save new password'))),
      if (Session.I.fingerprintOn) TextButton(onPressed: () async { Navigator.pop(c); final n1 = TextEditingController(), n2 = TextEditingController();
        final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(L.t('Forgot current password?'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 4), Text(L.t('Set a new one with your fingerprint.'), style: TextStyle(fontSize: 12.5)), const SizedBox(height: 14),
          PasswordField(controller: n1, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: n2, label: 'Confirm new password'), const SizedBox(height: 16),
          FilledButton.icon(onPressed: () => Navigator.pop(c, true), icon: const Icon(Icons.fingerprint), label: Text(L.t('Confirm with fingerprint')))])));
        if (ok != true) return; if (n1.text != n2.text) { if (mounted) toast(context, L.t('New passwords do not match'), error: true); return; }
        try { await Session.I.setPasswordWithFingerprint(n1.text); if (mounted) toast(context, L.t('Password changed ✓')); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } },
        child: Text(L.t('Forgot current password? Use fingerprint')))])));
  }
  Future<void> _toggleFingerprint(bool on) async {
    if (!on) { await Session.I.disableFingerprint(); setState(() => fp = false); return; }
    final pw = TextEditingController();
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Turn on fingerprint login'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 14), PasswordField(controller: pw, label: 'Your password'), const SizedBox(height: 16),
      FilledButton.icon(onPressed: () => Navigator.pop(c, true), icon: const Icon(Icons.fingerprint), label: Text(L.t('Continue')))])));
    if (ok != true) return;
    try { if (!await Session.I.verify('Confirm your fingerprint')) return; await Session.I.enableFingerprint(pw.text); setState(() => fp = true); if (mounted) toast(context, L.t('Fingerprint login is on ✓')); } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> _theme() async {
    final m = await showModalBottomSheet<String>(context: context, builder: (c) => Column(mainAxisSize: MainAxisSize.min, children: [
      for (final e in {'system': 'Same as phone', 'light': 'Light', 'dark': 'Dark', 'time': 'Auto by time (dark 7 PM – 7 AM)'}.entries) ListTile(title: Text(e.value), trailing: Brand.modeKey == e.key ? const Icon(Icons.check, color: Brand.orange) : null, onTap: () => Navigator.pop(c, e.key)),
      const SizedBox(height: 12)]));
    if (m != null) { await Brand.setModeKey(m); setState(() {}); }
  }
  Future<void> _language() async {
    final m = await showModalBottomSheet<String>(context: context, builder: (c) => Column(mainAxisSize: MainAxisSize.min, children: [
      for (final e in L.names.entries) ListTile(title: Text(e.value, style: const TextStyle(fontSize: 17)), trailing: L.lang.value == e.key ? const Icon(Icons.check, color: Brand.orange) : null, onTap: () => Navigator.pop(c, e.key)),
      const SizedBox(height: 12)]));
    if (m != null) { await L.set(m); setState(() {}); }
  }
  Future<void> _textSize() async {
    final m = await showModalBottomSheet<double>(context: context, builder: (c) => Column(mainAxisSize: MainAxisSize.min, children: [
      for (final e in {1.0: 'Normal', 1.15: L.t('बड़े अक्षर (Large)'), 1.3: L.t('बहुत बड़े अक्षर (Extra large)')}.entries) ListTile(title: Text(e.value, style: TextStyle(fontSize: 15 * e.key)), trailing: Brand.textScale.value == e.key ? const Icon(Icons.check, color: Brand.orange) : null, onTap: () => Navigator.pop(c, e.key)),
      const SizedBox(height: 12)]));
    if (m != null) { await Brand.setTextScale(m); setState(() {}); }
  }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c); final muted = t.colorScheme.onSurfaceVariant; final s = Session.I;
    Widget item(IconData i, String l, {Widget? trailing, VoidCallback? onTap, Color? color}) => ListTile(onTap: onTap, leading: Container(width: 38, height: 38, decoration: BoxDecoration(color: t.scaffoldBackgroundColor, borderRadius: BorderRadius.circular(11)), child: Icon(i, size: 20, color: color ?? muted)), title: Text(l, style: TextStyle(fontWeight: FontWeight.w600, color: color)), trailing: trailing ?? Icon(Icons.chevron_right, color: muted));
    return ListView(padding: EdgeInsets.zero, children: [
      Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Brand.navy, Brand.navy2, Brand.navy3])), padding: EdgeInsets.fromLTRB(20, MediaQuery.of(c).padding.top + 20, 20, 64),
        child: Column(children: [Stack(children: [Avatar(name: s.name ?? '', file: s.photo, size: 92), Positioned(right: 0, bottom: 0, child: InkWell(onTap: _changePhoto, child: Container(width: 32, height: 32, decoration: BoxDecoration(color: Brand.orange, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2)), child: const Icon(Icons.photo_camera, color: Colors.white, size: 16))))]),
          const SizedBox(height: 10), Text(s.name ?? '', style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4), Wrap(spacing: 6, children: [for (final p in [s.code, s.designation]) if (p != null && p.isNotEmpty) Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3), decoration: BoxDecoration(color: Colors.white.withValues(alpha: .14), borderRadius: BorderRadius.circular(20)), child: Text(p, style: const TextStyle(color: Colors.white, fontSize: 11)))])])),
      Transform.translate(offset: const Offset(0, -44), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: Constrained(child: Column(children: [
        Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Column(children: [
          for (final e in sections.entries) item(const {'profile': Icons.person_outline, 'documents': Icons.badge_outlined, 'rules': Icons.menu_book_outlined, 'advance': Icons.currency_rupee, 'help': Icons.support_agent, 'assets': Icons.laptop_chromebook, 'tasks': Icons.task_alt, 'worklog': Icons.edit_note, 'sounds': Icons.music_note_outlined, 'notifications': Icons.notifications_none}[e.key]!, L.t(e.value), onTap: () => open(e.key))]))),
        const SizedBox(height: 12),
        Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Column(children: [
          item(Icons.dark_mode_outlined, L.t('Dark mode'), onTap: _theme, trailing: Text(const {'dark': 'Dark', 'light': 'Light', 'time': 'By time'}[Brand.modeKey] ?? 'Auto', style: TextStyle(color: muted))),
          item(Icons.record_voice_over_outlined, L.t("Shree's voice"), onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const VoicePicker()))),
          ValueListenableBuilder<bool>(valueListenable: HelloShree.on, builder: (_, on, __) => item(Icons.hearing_outlined, L.t('Hello Shree (listen for my voice)'), trailing: Switch(value: on, activeColor: Brand.orange, onChanged: (_) => HelloShree.toggle()))),
          item(Icons.verified_user_outlined, L.t('Permissions'), onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PermissionsPage()))),
          item(Icons.translate, L.t('Language'), onTap: _language, trailing: Text(L.names[L.lang.value] ?? '', style: TextStyle(color: muted))),
          item(Icons.format_size, L.t('Text size'), onTap: _textSize, trailing: Text(Brand.textScale.value >= 1.3 ? 'Extra large' : Brand.textScale.value > 1.0 ? 'Large' : 'Normal', style: TextStyle(color: muted))),
          if (bio || fp) item(Icons.fingerprint, 'Fingerprint login', trailing: Switch(value: fp, activeColor: Brand.orange, onChanged: _toggleFingerprint)),
          item(Icons.lock_outline, 'App lock', trailing: Switch(value: AppLock.on, activeColor: Brand.orange, onChanged: (v) async { final ok = await AppLock.set(v); if (ok && mounted) setState(() {}); })),
          item(Icons.key_outlined, L.t('Change password'), onTap: _changePassword),
          item(Icons.system_update_outlined, L.t('Check for update'), onTap: () => Updater.check(context, manual: true), trailing: Text('v${Updater.appVersion}', style: TextStyle(color: muted))),
          item(Icons.logout, L.t('Log out'), color: Brand.err, trailing: const SizedBox.shrink(), onTap: () async {
            final all = await showDialog<String>(context: c, builder: (c) => AlertDialog(title: Text(L.t('Log out?')), content: Text(L.t('Keep your photo and fingerprint login on this phone for next time?')), actions: [
              TextButton(onPressed: () => Navigator.pop(c, 'all'), child: Text(L.t('Remove everything'))), FilledButton(onPressed: () => Navigator.pop(c, 'keep'), child: Text(L.t('Keep & log out')))]));
            if (all == null) return; await Tracker.I.stop(); await Reminders.cancelPunchOutAlarms(); await Api.I.setToken(null); if (all == 'all') { await Session.I.disableFingerprint(); await Session.I.forget(); }
            if (mounted) Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false); }),
        ]))),
        const SizedBox(height: 14), Text('SDI HRMS v${Updater.appVersion} · ${Brand.company}', style: TextStyle(fontSize: 11.5, color: muted)),
      ])))),
    ]);
  }

  Widget _section(String s) {
    switch (s) {
      case 'profile': return Loader<Map>(load: () async => Map.from(await Api.I.get('/me/profile')), builder: (c, p, reload) { final consent = p['gps_consent_at'] != null && p['gps_consent_revoked_at'] == null; return ListView(padding: const EdgeInsets.all(12), children: [
        for (final e in {'Employee ID': p['employee_code'], 'Designation': p['designation'], 'Department': p['department'], 'Site': p['site'], 'Manager': p['manager_name'], 'Shift': p['shift'], 'Joined': dmy(p['joining_date']), 'Mobile': p['phone'], 'Email': p['email'], 'Address': p['address'], 'Bank account': p['bank_account'], 'Aadhaar': p['aadhaar'], 'Date of birth': p['date_of_birth'] != null ? dmy(p['date_of_birth']) : null}.entries) ListTile(dense: true, title: Text(e.key), trailing: Text('${e.value ?? '—'}')),
        SwitchListTile(title: Text(L.t('Share location during work sessions')), subtitle: Text(L.t('Only between punch-in and punch-out. You can withdraw anytime.')), value: consent, onChanged: (v) async { await Api.I.post('/me/gps-consent', {'granted': v}); if (!v) await Tracker.I.stop(); reload(); }),
        FilledButton.icon(onPressed: () async { final r = await Navigator.push(c, MaterialPageRoute(builder: (_) => MyDetailsPage(profile: p))); if (r == true) reload(); }, icon: const Icon(Icons.edit), label: Text(L.t('Edit my details (mobile, email, bank, Aadhaar)'))),
        const SizedBox(height: 8), OutlinedButton.icon(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const MyInsurancePage())), icon: const Icon(Icons.health_and_safety), label: Text(L.t('Family & Insurance'))),
        const SizedBox(height: 8), OutlinedButton.icon(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const RatingsPage())), icon: const Icon(Icons.star_outline), label: Text(L.t('My monthly rating'))),
        const SizedBox(height: 8), OutlinedButton.icon(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const OvertimePage())), icon: const Icon(Icons.more_time), label: Text(L.t('My overtime'))),
        const SizedBox(height: 8), OutlinedButton.icon(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const MyRosterPage())), icon: const Icon(Icons.calendar_view_week), label: Text(L.t('My roster')))]); });
      case 'documents': return Loader<List>(load: () async => List.from(await Api.I.get('/me/documents')), builder: (c, d, reload) => ListView(padding: const EdgeInsets.all(8), children: [
        Padding(padding: EdgeInsets.all(8), child: Text(L.t('Aadhaar, PAN, bank passbook, certificates – photo या PDF upload करें। Admin check करके ✔ verify करेंगे।'), style: TextStyle(fontSize: 12.5))),
        const RequiredDocsCard(),
        for (final x in d) ListTile(leading: Icon(x['status'] == 'verified' ? Icons.verified : x['status'] == 'rejected' ? Icons.cancel_outlined : Icons.hourglass_top, color: x['status'] == 'verified' ? Brand.ok : x['status'] == 'rejected' ? Brand.err : Brand.warn),
          title: Text(x['doc_type'].toString().replaceAll('_', ' ')), subtitle: Text('${x['original_name'] ?? ''}\n${x['status'] == 'verified' ? 'Verified ✓' : x['status'] == 'rejected' ? 'Rejected – ${x['remarks'] ?? 'upload again'}' : 'Waiting for verification'}'), isThreeLine: true),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [for (final t in const {'aadhaar': 'Aadhaar', 'pan': 'PAN card', 'bank_passbook': 'Bank passbook / cheque', 'photo_id': 'Driving licence / Voter ID', 'education': 'Education certificate', 'other': 'Other'}.entries)
          ActionChip(avatar: const Icon(Icons.upload_file, size: 18), label: Text(t.value), onPressed: () async {
            final src = await showModalBottomSheet<String>(context: c, builder: (c) => Column(mainAxisSize: MainAxisSize.min, children: [
              ListTile(leading: const Icon(Icons.photo_camera_outlined), title: Text(L.t('Camera से photo')), onTap: () => Navigator.pop(c, 'camera')),
              ListTile(leading: const Icon(Icons.folder_open), title: Text(L.t('Gallery / PDF file')), onTap: () => Navigator.pop(c, 'file')), const SizedBox(height: 10)]));
            if (src == null) return; String? path;
            if (src == 'camera') { path = (await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600))?.path; }
            else { path = (await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['jpg', 'jpeg', 'png', 'pdf']))?.files.single.path; }
            if (path == null) return;
            try { final f = await Api.I.upload('/me/files?purpose=document', File(path)); await Api.I.post('/me/documents', {'doc_type': t.key, 'file_id': f['id']}); reload(); if (c.mounted) toast(c, '${t.value} uploaded ✓'); }
            catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } })]),
      ]));
      case 'assets': return Loader<List>(load: () async => List.from(await Api.I.get('/me/assets')), builder: (c, d, reload) => ListView(children: [for (final a in d) ListTile(title: Text(a['name']), subtitle: Text('${a['asset_code']} · ${a['serial_no'] ?? a['imei'] ?? a['registration_no'] ?? ''}\nIssued ${dmy(a['issued_at'])}'), isThreeLine: true,
        trailing: a['acknowledged_at'] != null ? chip('acknowledged') : FilledButton.tonal(style: FilledButton.styleFrom(minimumSize: const Size(80, 40), maximumSize: const Size(160, 40)), onPressed: () async { await Api.I.post('/me/assets/${a['assignment_id']}/acknowledge'); reload(); }, child: Text(L.t('Acknowledge'))))]));
      case 'tasks': return Loader<List>(load: () async => List.from(await Api.I.get('/me/tasks')), builder: (c, d, reload) => ListView(children: [for (final t in d) ListTile(title: Text(t['title']), subtitle: Text('${t['project'] ?? ''} · due ${dmy(t['due_date'])}'), trailing: chip(t['status']),
        onTap: ['open', 'reopened', 'in_progress'].contains(t['status']) ? () async { await Api.I.post('/me/tasks/${t['id']}/status', {'status': t['status'] == 'in_progress' ? 'submitted' : 'in_progress'}); reload(); } : null)]));
      case 'worklog': return Loader<List>(load: () async => List.from(await Api.I.get('/me/worklogs')), builder: (c, d, reload) => ListView(children: [
        ListTile(leading: const Icon(Icons.add), title: Text(L.t('Add today’s work')), onTap: () => _addLog(c, reload)),
        for (final l in d) ListTile(title: Text(l['title']), subtitle: Text('${dmy(l['log_date'])} · ${l['activity_type'].toString().replaceAll('_', ' ')}${l['hours'] != null ? ' · ${l['hours']} h' : ''}'), trailing: chip(l['status']))]));
      case 'sounds': return Loader<Map>(load: () async => Map.from(await Api.I.get('/me/audio')), builder: (c, a, reload) { final lib = a['library'] as List; return ListView(padding: const EdgeInsets.all(8), children: [
        Card(child: ListTile(leading: const Icon(Icons.alarm, color: Brand.orange), title: Text(L.t('Test punch-out alarm')), subtitle: Text(L.t('5 सेकंड में alarm बजेगा – आवाज़ चेक करें')),
          trailing: SizedBox(width: 92, height: 40, child: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(80, 40), maximumSize: const Size(92, 40), padding: const EdgeInsets.symmetric(horizontal: 12)), onPressed: () async { await Reminders.testAlarm(); if (c.mounted) toast(c, L.t('5 सेकंड रुकिए… alarm बजेगा')); }, child: Text(L.t('Test')))))),
        Padding(padding: const EdgeInsets.all(8), child: Text('${a['note']}\nअगर आवाज़ न आए: phone का volume, “Do not disturb” बंद, और Settings → Apps → SDI HRMS → Notifications → Punch-out alarm → Sound चालू करें।', style: const TextStyle(fontSize: 12))),
        for (final e in a['events'] as List) ListTile(title: Text(e['event_key'].toString().replaceAll('_', ' ')), subtitle: Text(e['muted'] == true ? 'muted' : (lib.where((l) => l['id'] == e['clip_id']).map((l) => l['title']).firstOrNull ?? 'system default')),
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            if (e['muted'] != true) IconButton(icon: const Icon(Icons.play_arrow), onPressed: () { final f = lib.where((l) => l['id'] == e['clip_id']).toList(); player.play(f.isEmpty ? AssetSource('sounds/${e['event_key']}.wav') : UrlSource(Api.I.fileUrl(f.first['file_id']))); }),
            PopupMenuButton<int>(onSelected: (v) async { await Api.I.post('/me/audio/prefs', {'event_key': e['event_key'], 'clip_id': v > 0 ? v : null, 'enabled': v != -1}); reload(); }, itemBuilder: (_) => [PopupMenuItem(value: 0, child: Text(L.t('Company default'))), for (final l in lib.where((l) => l['category'] == e['event_key'] || l['category'] == 'custom_ringtone')) PopupMenuItem(value: l['id'] as int, child: Text(l['title'])), PopupMenuItem(value: -1, child: Text(L.t('Mute')))])])),
        OutlinedButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.audio); if (r?.files.single.path == null) return; try { await Api.I.upload('/me/audio/clips', File(r!.files.single.path!), fields: {'title': r.files.single.name, 'category': 'custom_ringtone', 'source': 'employee_upload'}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, icon: const Icon(Icons.upload), label: Text(L.t('Upload my ringtone / voice')))]); });
      default: return Loader<List>(load: () async => List.from(await Api.I.get('/me/notifications')), builder: (c, d, reload) => ListView(children: [for (final n in d) ListTile(tileColor: n['is_read'] == true ? null : Theme.of(c).colorScheme.primary.withOpacity(.06), title: Text(n['title']), subtitle: Text('${n['body'] ?? ''}\n${hhmm(n['created_at'])}'), isThreeLine: true)]));
    }
  }
  Future<void> _editProfile(BuildContext c, Map p, VoidCallback reload) async {
    final fields = (p['self_editable_fields'] as List).where((f) => f != 'photo_file_id').toList(); final ctl = {for (final f in fields) f: TextEditingController(text: p[f]?.toString() ?? '')};
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      for (final f in fields) Padding(padding: const EdgeInsets.only(bottom: 8), child: TextField(controller: ctl[f], decoration: InputDecoration(labelText: f.toString().replaceAll('_', ' ')))),
      FilledButton(onPressed: () async { try { await Api.I.patch('/me/profile', {for (final f in fields) f: ctl[f]!.text}); if (c.mounted) Navigator.pop(c); reload(); } catch (e) { toast(c, e.toString(), error: true); } }, child: Text(L.t('Save')))])));
  }
  Future<void> _addLog(BuildContext c, VoidCallback reload) async {
    final title = TextEditingController(), hours = TextEditingController(), km = TextEditingController(), ach = TextEditingController(); String type = 'site_visit';
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      DropdownButtonFormField<String>(value: type, items: [for (final t in ['site_visit', 'client_meeting', 'vendor_meeting', 'purchase', 'travel', 'office_work', 'other']) DropdownMenuItem(value: t, child: Text(t.replaceAll('_', ' ')))], onChanged: (v) => set(() => type = v!)),
      TextField(controller: title, decoration: InputDecoration(labelText: L.t('What did you do?'), suffixIcon: MicButton(controller: title))), TextField(controller: hours, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Hours'))),
      TextField(controller: km, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Km travelled'))), TextField(controller: ach, decoration: InputDecoration(labelText: L.t('Achievement'), suffixIcon: MicButton(controller: ach))), const SizedBox(height: 10),
      FilledButton(onPressed: () async { try { await Api.I.post('/me/worklogs', {'log_date': ymd(DateTime.now()), 'activity_type': type, 'title': title.text, 'hours': double.tryParse(hours.text), 'km_travelled': double.tryParse(km.text), 'achievements': ach.text}..removeWhere((k, v) => v == null)); if (c.mounted) Navigator.pop(c); reload(); } catch (e) { toast(c, e.toString(), error: true); } }, child: Text(L.t('Save')))]))));
  }
}


/// #37 — which documents HR needs for the complete employee file, with their review status.
class RequiredDocsCard extends StatelessWidget {
  const RequiredDocsCard({super.key});
  @override Widget build(BuildContext c) => FutureBuilder(future: Api.I.get('/me/file-status'), builder: (c, snap) {
    if (!snap.hasData) return const SizedBox.shrink();
    final d = Map<String, dynamic>.from(snap.data as Map); final req = List.from(d['required'] ?? []);
    if (req.isEmpty) return const SizedBox.shrink();
    Color col(String s) => s == 'verified' ? Brand.ok : s == 'pending' ? Brand.warn : s == 'rejected' ? Brand.err : Colors.grey;
    String txt(String s) => L.t(s == 'verified' ? 'Verified' : s == 'pending' ? 'Waiting for verification' : s == 'rejected' ? 'Rejected – upload again' : 'Not uploaded');
    return Card(margin: const EdgeInsets.fromLTRB(8, 0, 8, 8), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('${L.t('Profile')} ${d['profile_percent']}% · ${L.t('Required documents')}', style: const TextStyle(fontWeight: FontWeight.w800)),
      const SizedBox(height: 6),
      for (final r in req) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [
        Icon(r['status'] == 'verified' ? Icons.check_circle : Icons.radio_button_unchecked, size: 18, color: col('${r['status']}')), const SizedBox(width: 8),
        Expanded(child: Text(L.t('${r['label']}'))), Text(txt('${r['status']}'), style: TextStyle(fontSize: 12, color: col('${r['status']}'))),
      ])),
    ])));
  });
}
