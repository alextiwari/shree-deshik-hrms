import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/location.dart';
import '../core/theme.dart';
import 'common.dart';
import 'login.dart';
import 'loan_connect.dart';

/// Home-loan agent app: own files only – documents (photo / PDF upload), stage, bank queries, and the daily report (cannot be changed afterwards).
const _act = {'customer_visit': 'Customer visit', 'phone_call': 'Phone call', 'bank_visit': 'Bank visit', 'document_collection': 'Document collection', 'bank_follow_up': 'Bank follow-up', 'office_work': 'Office work', 'no_activity': 'No activity (reason)'};
const _docSt = {'not_received': 'Not received', 'received': 'Received', 'uploaded': 'Uploaded', 'under_verification': 'Under verification', 'approved': 'Approved', 'rejected': 'Rejected', 'reupload': 'Re-upload required', 'na': 'Not applicable'};
Color _docC(String s) => s == 'approved' ? Brand.ok : ['rejected', 'reupload'].contains(s) ? Brand.err : ['uploaded', 'under_verification', 'received'].contains(s) ? Brand.blue : Brand.warn;

/// Pick a photo (camera) or a PDF / image file and upload it as loan evidence. Returns the file id.
Future<String?> loanUpload(BuildContext c) async {
  final how = await showModalBottomSheet<String>(context: c, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
    ListTile(leading: const Icon(Icons.photo_camera), title: Text(L.t('Take photo')), onTap: () => Navigator.pop(s, 'cam')),
    ListTile(leading: const Icon(Icons.attach_file), title: Text(L.t('Choose PDF / image')), onTap: () => Navigator.pop(s, 'file'))])));
  File? f;
  if (how == 'cam') { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 65, maxWidth: 1800); if (x != null) f = File(x.path); }
  if (how == 'file') { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); final p = r?.files.single.path; if (p != null) f = File(p); }
  if (f == null) return null;
  try { final r = await Api.I.upload('/loan/upload', f); return '${r['file_id']}'; } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); return null; }
}

class LoanAgentApp extends StatefulWidget { const LoanAgentApp({super.key}); @override State<LoanAgentApp> createState() => _LoanAgentS(); }
class _LoanAgentS extends State<LoanAgentApp> {
  int k = 0; String q = '';
  @override Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(title: Text(L.t('My loan files')), actions: [IconButton(tooltip: L.t('Change password'), icon: const Icon(Icons.key), onPressed: () => changePw(c)), IconButton(tooltip: L.t('Log out'), icon: const Icon(Icons.logout), onPressed: () async { await Api.I.setToken(null); if (c.mounted) Navigator.of(c).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false); })]),
    body: RefreshIndicator(onRefresh: () async => setState(() => k++), child: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/loan/me'), await Api.I.get('/loan/files')], builder: (c, d, _) {
      final me = Map.from(d[0]); final kp = Map.from(me['kpi']); final files = List<Map>.from((d[1] as List).map((x) => Map.from(x))).where((f) => q.isEmpty || '${f['customer_name']} ${f['unit']} ${f['phone']}'.toLowerCase().contains(q.toLowerCase())).toList();
      Widget tile(String t, dynamic v, IconData ic, Color col) => Container(padding: const EdgeInsets.all(10), decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border(left: BorderSide(color: col, width: 4)), color: col.withValues(alpha: .08)),
        child: Row(children: [Icon(ic, color: col, size: 22), const SizedBox(width: 8), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${v ?? 0}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)), Text(L.t(t), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11))]))]));
      return ListView(padding: const EdgeInsets.all(12), children: [
        Text('${L.t('Namaste')} ${'${me['agent']['name']}'.split(' ').first} 🙏', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        Text('${L.t('Daily report for every file by')} ${'${me['agent']['report_by']}'.substring(0, 5)}', style: TextStyle(color: Theme.of(c).colorScheme.onSurfaceVariant)), const SizedBox(height: 10),
        GridView.count(crossAxisCount: 3, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 1.9, children: [
          tile('Total files', kp['files'], Icons.folder, Brand.blue), tile('Report pending', kp['report_pending'], Icons.edit_note, Brand.orange), tile('Docs pending', kp['docs_pending'], Icons.description_outlined, Brand.warn),
          tile('At bank', kp['at_bank'], Icons.account_balance, const Color(0xFF14264B)), tile('Bank queries', kp['queries'], Icons.help_outline, Brand.err), tile('Sanctioned', kp['sanctioned'], Icons.verified, Brand.blue),
          tile('Disbursed', kp['disbursed'], Icons.payments, Brand.ok), tile('Docs done', kp['docs_done'], Icons.task_alt, Brand.ok), tile('Overdue', kp['overdue'], Icons.alarm, Brand.err)]),
        const SizedBox(height: 10),
        TextField(decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: L.t('Search customer / unit'), isDense: true), onChanged: (v) => setState(() => q = v)), const SizedBox(height: 8),
        if (files.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Center(child: Text(L.t('No files given to you yet')))),
        for (final f in files) Card(child: ListTile(onTap: () async { await Navigator.push(c, MaterialPageRoute(builder: (_) => LoanFilePage(id: f['id'] as int))); setState(() => k++); },
          title: Text('${f['customer_name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${f['project']} · ${f['unit'] ?? ''}\n${L.t('Docs')} ${(f['docs_total'] ?? 0) - (f['docs_pending'] ?? 0)}/${f['docs_total']} · ${'${f['stage']}'.replaceAll('_', ' ')}'), isThreeLine: true,
          trailing: f['reported_today'] == true ? const Icon(Icons.check_circle, color: Brand.ok) : Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: Brand.orange.withValues(alpha: .15), borderRadius: BorderRadius.circular(8)), child: Text(L.t('Report'), style: const TextStyle(color: Brand.orange, fontWeight: FontWeight.w800, fontSize: 12)))))]);
    })));
}

class LoanFilePage extends StatefulWidget { final int id; const LoanFilePage({super.key, required this.id}); @override State<LoanFilePage> createState() => _LoanFileS(); }
class _LoanFileS extends State<LoanFilePage> {
  int k = 0;
  void reload() => setState(() => k++);
  @override Widget build(BuildContext c) => Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/loan/files/${widget.id}'), await Api.I.get('/loan/meta')], builder: (c, d, _) {
    final f = Map.from(d[0]); final m = Map.from(d[1]); final docs = List<Map>.from((f['docs'] as List).map((x) => Map.from(x)));
    return DefaultTabController(length: 4, child: Scaffold(appBar: AppBar(title: Text('${f['customer_name']}'), bottom: TabBar(isScrollable: true, tabs: [Tab(text: L.t('Report')), Tab(text: '${L.t('Documents')} (${docs.where((x) => x['applicant'] != 'project' && !['approved', 'na'].contains(x['status'])).length})'), Tab(text: L.t('Bank')), Tab(text: L.t('Stage'))]),
      actions: [IconButton(icon: const Icon(Icons.call), onPressed: () => launchUrl(Uri.parse('tel:${f['phone']}')))]),
      floatingActionButton: FloatingActionButton.extended(backgroundColor: Brand.orange, onPressed: () async { if (await reportSheet(c, f) == true) reload(); }, icon: const Icon(Icons.edit_note, color: Colors.white), label: Text(L.t("Today's report"), style: const TextStyle(color: Colors.white))),
      body: TabBarView(children: [
        ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
          Card(child: ListTile(title: Text('${f['project']} · ${f['unit'] ?? ''}'), subtitle: Text('${f['phone']} · ${f['customer_type'] == 'self_employed' ? 'Self-employed' : 'Salaried'}${f['co_applicant'] != null ? ' · co-applicant ${f['co_applicant']}' : ''}\n${L.t('Next')}: ${f['next_action'] ?? '—'}'), isThreeLine: true)),
          if ((f['reports'] as List).isEmpty) Padding(padding: const EdgeInsets.all(20), child: Text(L.t('No report yet'))),
          for (final r in f['reports']) Card(child: ListTile(title: Text('${dateOnly(r['report_date'])} · ${L.t(_act['${r['activity']}'] ?? '')}${r['correction_of'] != null ? ' (correction)' : ''}'), subtitle: Text('${r['work'] ?? r['no_activity_reason'] ?? ''}${r['next_action'] != null ? '\n→ ${r['next_action']}' : ''}')))]),
        ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
          for (final g in [['main', 'Customer'], ['co', 'Co-applicant'], ['project', 'Agreement & project']]) if (docs.any((x) => x['applicant'] == g[0])) ...[Section(L.t(g[1])),
            for (final x in docs.where((x) => x['applicant'] == g[0])) Card(child: ListTile(title: Text('${x['name']}'), subtitle: Text('${L.t(_docSt['${x['status']}'] ?? '')}${x['note'] != null ? ' – ${x['note']}' : ''}${x['version'] > 0 ? ' · v${x['version']}' : ''}', style: TextStyle(color: _docC('${x['status']}'))),
              trailing: IconButton(icon: const Icon(Icons.upload_file), onPressed: () async { final id = await loanUpload(c); if (id == null) return; try { await Api.I.post('/loan/docs/${x['id']}/file', {'file_id': id}); if (c.mounted) toast(c, L.t('Uploaded ✓')); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } })))]]),
        ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
          for (final a in f['apps']) Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${a['bank']} · ${a['status']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)), Text('${a['app_no'] ?? ''}  ${L.t('Applied')} ${inr(a['applied_amount'])}${a['sanctioned_amount'] != null ? ' · ${L.t('Sanctioned')} ${inr(a['sanctioned_amount'])}' : ''}'),
            for (final q in a['queries']) Text('❓ ${q['query']}${q['resolution'] != null ? '\n   ↳ ${q['resolution']}' : ''}'),
            Row(children: [TextButton(onPressed: () async { final t = await ask(c, L.t('Bank query')); if (t == null) return; try { await Api.I.post('/loan/apps/${a['id']}/queries', {'query': t}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Add query'))),
              for (final q in (a['queries'] as List).where((q) => q['resolved_on'] == null)) TextButton(onPressed: () async { final t = await ask(c, L.t('How was it resolved?')); if (t == null) return; try { await Api.I.patch('/loan/queries/${q['id']}', {'resolution': t}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Resolve query'))),
              TextButton(onPressed: () => askLoanChange(c, Map.from(f), Map.from(a), reload), child: Text(L.t('Ask for a change')))])]))),
          OutlinedButton.icon(onPressed: () async { final b = await ask(c, L.t('Bank name')); if (b == null) return; final no = await ask(c, L.t('Application no. (optional)'), optional: true); try { await Api.I.post('/loan/files/${f['id']}/apps', {'bank': b, if (no != null && no.isNotEmpty) 'app_no': no}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, icon: const Icon(Icons.add), label: Text(L.t('Bank application')))]),
        ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), children: [
          Text('${L.t('Now')}: ${'${f['stage_label']}'}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), const SizedBox(height: 8),
          for (final s in (m['stages'] as List).where((s) => (m['agent_stages'] as List).contains(s[0]))) ListTile(dense: true, leading: Icon(s[0] == f['stage'] ? Icons.radio_button_checked : Icons.radio_button_off, color: s[0] == f['stage'] ? Brand.orange : null), title: Text('${s[1]}'),
            onTap: s[0] == f['stage'] ? null : () async { final rm = await ask(c, '${s[1]} – ${L.t('remarks')}', optional: true); try { await Api.I.post('/loan/files/${f['id']}/stage', {'stage': s[0], if (rm != null && rm.isNotEmpty) 'remarks': rm}); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }),
          const Divider(), for (final g in (f['stages'] as List).reversed) ListTile(dense: true, title: Text('${'${g['stage']}'.replaceAll('_', ' ')} ${g['remarks'] != null ? '– ${g['remarks']}' : ''}'), subtitle: Text('${dts2(g['at'])} · ${g['by_name'] ?? ''}'))]),
      ])));
  });
}
String dateOnly(dynamic d) => '$d'.substring(0, 10);
String dts2(dynamic d) { final t = DateTime.tryParse('$d')?.toLocal(); return t == null ? '' : '${t.day}/${t.month} ${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}'; }
Future<String?> ask(BuildContext c, String title, {bool optional = false}) async {
  final t = TextEditingController();
  final ok = await showDialog<bool>(context: c, builder: (s) => AlertDialog(title: Text(title), content: TextField(controller: t, autofocus: true, maxLines: 3, minLines: 1), actions: [TextButton(onPressed: () => Navigator.pop(s, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(s, true), child: Text(L.t('OK')))]));
  if (ok != true) return null; final v = t.text.trim(); if (v.isEmpty && !optional) return null; return v;
}

/// Daily report form. Visits record the location (with permission).
Future<bool?> reportSheet(BuildContext context, Map f) {
  String act = 'phone_call'; final c = {for (final k in ['work', 'customer_visit', 'phone_call', 'bank_visit', 'docs_collected', 'docs_pending', 'bank_update', 'bank_query', 'next_action', 'remarks', 'no_activity_reason']) k: TextEditingController()};
  DateTime? next; final ev = <String>[]; String? err; var busy = false;
  return showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) {
    Widget tf(String k, String l, {int lines = 1}) => Padding(padding: const EdgeInsets.only(top: 8), child: TextField(controller: c[k], maxLines: lines, minLines: 1, decoration: InputDecoration(labelText: L.t(l), isDense: true)));
    return SafeArea(child: Padding(padding: EdgeInsets.fromLTRB(16, 8, 16, MediaQuery.of(s).viewInsets.bottom + 16), child: SingleChildScrollView(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Text("${L.t("Today's report")} · ${f['customer_name']}", style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), Text(L.t('Cannot be changed after submitting'), style: TextStyle(fontSize: 12, color: Theme.of(s).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 8), Wrap(spacing: 6, runSpacing: 4, children: [for (final e in _act.entries) ChoiceChip(label: Text(L.t(e.value), style: const TextStyle(fontSize: 12)), selected: act == e.key, onSelected: (_) => set(() => act = e.key))]),
      if (act == 'no_activity') tf('no_activity_reason', 'Reason for no activity *', lines: 2) else ...[
        tf('work', "Today's work *", lines: 3),
        if (act == 'customer_visit') tf('customer_visit', 'Visit details *'), if (act == 'phone_call') tf('phone_call', 'Call details'), if (act == 'bank_visit') tf('bank_visit', 'Bank visit details'),
        tf('docs_collected', 'Documents collected'), tf('docs_pending', 'Documents pending'), tf('bank_update', 'Bank application update'), tf('bank_query', 'Bank query'), tf('next_action', 'Next action'),
        ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(L.t('Next follow-up')), subtitle: Text(next == null ? '—' : '${next!.day}/${next!.month}/${next!.year}'), onTap: () async { final d = await showDatePicker(context: s, firstDate: DateTime.now(), lastDate: DateTime.now().add(const Duration(days: 120)), initialDate: DateTime.now().add(const Duration(days: 1))); if (d != null) set(() => next = d); }),
        tf('remarks', 'Remarks')],
      const SizedBox(height: 6), OutlinedButton.icon(onPressed: () async { final id = await loanUpload(s); if (id != null) set(() => ev.add(id)); }, icon: const Icon(Icons.attach_file), label: Text('${L.t('Photo / PDF evidence')} (${ev.length})')),
      if (err != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(err!, style: const TextStyle(color: Brand.err))),
      const SizedBox(height: 8),
      FilledButton(onPressed: busy ? null : () async {
        set(() { busy = true; err = null; });
        final body = <String, dynamic>{'activity': act, for (final e in c.entries) if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(), if (next != null) 'next_followup': '${next!.year}-${next!.month.toString().padLeft(2, '0')}-${next!.day.toString().padLeft(2, '0')}', if (ev.isNotEmpty) 'evidence': ev};
        if (act == 'customer_visit') { final p = await Tracker.accurate(maxWait: const Duration(seconds: 8)); if (p != null) body.addAll({'latitude': p.latitude, 'longitude': p.longitude, 'accuracy_m': p.accuracy}); }
        try { await Api.I.post('/loan/files/${f['id']}/reports', body); if (s.mounted) Navigator.pop(s, true); } catch (e) { set(() { busy = false; err = e.toString(); }); }
      }, child: Text(busy ? L.t('Submitting…') : L.t('Submit report'))),
    ]))));
  }));
}

Future<void> changePw(BuildContext context) async {
  final a = TextEditingController(), b = TextEditingController(), cc = TextEditingController();
  await showModalBottomSheet(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text(L.t('Change password'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
    PasswordField(controller: a, label: 'Current password', action: TextInputAction.next), const SizedBox(height: 10),
    PasswordField(controller: b, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: cc, label: 'Confirm new password'), const SizedBox(height: 6),
    Text(L.t('At least 10 characters with letters and numbers'), style: const TextStyle(fontSize: 12)), const SizedBox(height: 12),
    FilledButton(onPressed: () async {
      if (b.text != cc.text) { toast(c, L.t('New passwords do not match'), error: true); return; }
      try { await Api.I.post('/auth/change-password', {'current_password': a.text, 'new_password': b.text}); if (c.mounted) { Navigator.pop(c); toast(context, L.t('Password changed ✓')); } } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Save new password')))])));
}
