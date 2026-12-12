import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #42 — customer's own home-loan screen, partner's loan progress, agent "ask for a change".
String _cr(dynamic v) { final x = num.tryParse('${v ?? 0}') ?? 0; if (x >= 10000000) return '₹${(x / 10000000).toStringAsFixed(2)} Cr'; if (x >= 100000) return '₹${(x / 100000).toStringAsFixed(1)} L'; return inr(x); }
Widget _chip(String t, Color c) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4), decoration: BoxDecoration(color: c.withValues(alpha: .13), borderRadius: BorderRadius.circular(8)), child: Text(t, style: TextStyle(color: c, fontWeight: FontWeight.w800, fontSize: 12)));

class CustomerLoanPage extends StatefulWidget { const CustomerLoanPage({super.key}); @override State<CustomerLoanPage> createState() => _CustLoan(); }
class _CustLoan extends State<CustomerLoanPage> {
  int k = 0; String? busyDoc;
  Future<void> _upload(BuildContext c, Map d) async {
    final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); final p = r?.files.single.path; if (p == null) return;
    setState(() => busyDoc = '${d['id']}');
    try { await Api.I.upload('/customer/loans/docs/${d['id']}/upload', File(p)); if (c.mounted) toast(c, L.t('Uploaded – the loan team will check it')); setState(() => k++); } catch (e) { if (c.mounted) toast(c, '$e', error: true); }
    if (mounted) setState(() => busyDoc = null);
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Home loan'))), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/customer/loans')), builder: (ctx, d, reload) {
    final files = List.from(d['files']);
    if (files.isEmpty) return Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No home-loan file yet. If you need a loan, ask your sales contact – the loan team will help.'), textAlign: TextAlign.center));
    return ListView(padding: const EdgeInsets.all(12), children: [for (final f in files) Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${f['project']} · ${f['unit'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)), const SizedBox(height: 6), _chip('${f['stage_label']}', Brand.blue),
        if (f['loan_required'] != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${L.t('Loan required')}: ${_cr(f['loan_required'])}')),
        if (f['next_action'] != null) Text('${L.t('Next step')}: ${f['next_action']}'),
        if (f['agent'] != null) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.support_agent, color: Brand.orange), title: Text('${L.t('Your loan agent')}: ${f['agent']}'),
          trailing: f['agent_phone'] == null ? null : IconButton(icon: const Icon(Icons.call, color: Brand.ok), onPressed: () => launchUrl(Uri.parse('tel:${f['agent_phone']}')))),
      ]))),
      Section(L.t('Banks')),
      if ((f['banks'] as List).isEmpty) Padding(padding: const EdgeInsets.all(10), child: Text(L.t('Not applied yet.'))),
      for (final b in f['banks']) Card(child: ListTile(dense: true, leading: const Icon(Icons.account_balance), title: Text('${b['bank']}'), trailing: b['status'] == 'sanctioned' && b['sanctioned_amount'] != null ? _chip('${L.t('Sanctioned')} ${_cr(b['sanctioned_amount'])}', Brand.ok) : _chip(L.t('${b['status']}'), Colors.grey))),
      if ((f['queries'] as List).isNotEmpty) ...[Section(L.t('Questions from the bank')), for (final q in f['queries']) Card(child: ListTile(dense: true, title: Text('${q['bank']}: ${q['query']}'), trailing: _chip(q['resolved_on'] != null ? L.t('Answered') : L.t('Open'), q['resolved_on'] != null ? Brand.ok : Brand.warn)))],
      Section('${L.t('Documents')} · ${f['pending']} ${L.t('needed')}'),
      for (final dd in f['docs']) Card(child: ListTile(dense: true,
        leading: Text(dd['status'] == 'approved' ? '✅' : ['uploaded', 'under_verification'].contains(dd['status']) ? '🕒' : dd['status'] == 'na' ? '➖' : '📎', style: const TextStyle(fontSize: 18)),
        title: Text('${dd['name']}${dd['applicant'] == 'co' ? ' (${L.t('co-applicant')})' : ''}'), subtitle: dd['note'] != null ? Text('${dd['note']}', style: const TextStyle(color: Brand.err)) : null,
        trailing: ['approved', 'na'].contains(dd['status']) ? null : busyDoc == '${dd['id']}' ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2))
          : TextButton(onPressed: () => _upload(ctx, Map.from(dd)), child: Text(['uploaded', 'under_verification'].contains(dd['status']) ? L.t('Upload again') : L.t('Upload'))))),
      Padding(padding: const EdgeInsets.all(8), child: Text(L.t("Your documents stay inside Shree Deshik Infra's system and are seen only by the loan team and your loan agent."), style: const TextStyle(fontSize: 12, color: Colors.grey))),
    ]))]);
  }));
}

class PartnerLoansPage extends StatelessWidget {
  const PartnerLoansPage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Home loans'))), body: Loader<Map>(load: () async => Map.from(await Api.I.get('/partner/loans')), builder: (ctx, d, reload) {
    final rows = List.from(d['files']);
    if (rows.isEmpty) return Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No loan files for your customers yet.'), textAlign: TextAlign.center));
    return ListView(padding: const EdgeInsets.all(12), children: [for (final r in rows) Card(child: ListTile(
      title: Text('${r['customer_name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
      subtitle: Text('${r['project']} · ${r['unit'] ?? ''}\n${L.t('Banks')}: ${r['banks']} · ${L.t('Documents pending')}: ${r['docs_pending']}${r['agent'] != null ? '\n${L.t('Loan agent')}: ${r['agent']}' : ''}'), isThreeLine: true,
      trailing: r['sanctioned'] == true ? _chip(L.t('Sanctioned'), Brand.ok) : _chip('${r['stage_label']}', Brand.blue)))]);
  }));
}

/// Agent / loan team: ask for a material change (a Loan Manager approves).
Future<void> askLoanChange(BuildContext c, Map file, Map app, VoidCallback done) async {
  final ctl = {for (final k in ['sanctioned_amount', 'rate', 'tenure_months', 'emi', 'app_no', 'applied_amount']) k: TextEditingController()};
  final why = TextEditingController(); String status = '';
  final labels = {'sanctioned_amount': 'Sanctioned amount', 'rate': 'Interest rate %', 'tenure_months': 'Tenure (months)', 'emi': 'EMI', 'app_no': 'Application no.', 'applied_amount': 'Applied amount'};
  final ok = await showDialog<bool>(context: c, builder: (dc) => StatefulBuilder(builder: (dc, ss) => AlertDialog(title: Text('${L.t('Ask for a change')} – ${app['bank']}'), content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
    DropdownButtonFormField<String>(value: status, decoration: InputDecoration(labelText: L.t('Bank status')), items: [DropdownMenuItem(value: '', child: Text(L.t('No change'))), for (final s in ['processing', 'query', 'sanctioned', 'rejected', 'withdrawn']) DropdownMenuItem(value: s, child: Text(L.t(s)))], onChanged: (v) => ss(() => status = v ?? '')),
    for (final e in ctl.entries) TextField(controller: e.value, keyboardType: e.key == 'app_no' ? TextInputType.text : const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: L.t(labels[e.key]!))),
    TextField(controller: why, decoration: InputDecoration(labelText: '${L.t('Why')} *')),
    const SizedBox(height: 6), Text(L.t('A Loan Manager approves this before anything changes.'), style: const TextStyle(fontSize: 12, color: Colors.grey)),
  ])), actions: [TextButton(onPressed: () => Navigator.pop(dc, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(dc, why.text.trim().isNotEmpty), child: Text(L.t('Send for approval')))])));
  if (ok != true) return;
  final changes = <String, dynamic>{if (status.isNotEmpty) 'status': status, for (final e in ctl.entries) if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim()};
  if (changes.isEmpty) { if (c.mounted) toast(c, L.t('Fill at least one new value'), error: true); return; }
  try { await Api.I.post('/loan/files/${file['id']}/change-requests', {'kind': 'application', 'app_id': app['id'], 'changes': changes, 'reason': why.text.trim()}); if (c.mounted) toast(c, L.t('Sent for approval ✓')); done(); }
  catch (e) { if (c.mounted) toast(c, '$e', error: true); }
}
