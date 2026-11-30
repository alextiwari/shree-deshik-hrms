import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:file_picker/file_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:intl/intl.dart';
import '../core/theme.dart';
import '../core/api.dart';
import 'common.dart';
import '../core/lang.dart';

class MoneyScreen extends StatefulWidget { final String? start; const MoneyScreen({super.key, this.start}); @override State<MoneyScreen> createState() => _S(); }
class _S extends State<MoneyScreen> {
  int k = 0;
  @override void didUpdateWidget(MoneyScreen o) { super.didUpdateWidget(o);
    if (widget.start == 'payslips' && o.start != 'payslips') WidgetsBinding.instance.addPostFrameCallback((_) => _payslips(context));
    if (widget.start == 'new' && o.start != 'new') WidgetsBinding.instance.addPostFrameCallback((_) => _newClaim(context)); }
  Future<void> _open(BuildContext c, Map s) async { try { final p = await Api.I.download('/payslips/${s['id']}.pdf', 'Payslip-${s['period']}.pdf'); await OpenFilex.open(p); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }
  void _payslips(BuildContext c) => showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => SizedBox(height: MediaQuery.of(c).size.height * .7, child: Loader<List>(load: () async => List.from(await Api.I.get('/me/payslips')), builder: (c, d, _) => ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 20), children: [
    Text(L.t('All payslips'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
    if (d.isEmpty) Padding(padding: EdgeInsets.all(24), child: Text(L.t('Payslips appear here once payroll is finalised.'))),
    for (final s in d) ListTile(contentPadding: EdgeInsets.zero, leading: const IconBox(Icons.description_outlined, Brand.blue, size: 42), title: Text(_period(s['period']), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('Gross ${inr(s['gross'])} · Net ${inr(s['net'])}'), trailing: IconButton(icon: const Icon(Icons.download), onPressed: () => _open(c, s)))]))));
  void _allowances(BuildContext c) => showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => SizedBox(height: MediaQuery.of(c).size.height * .6, child: Loader<List>(load: () async => List.from(await Api.I.get('/me/allowances')), builder: (c, d, _) => ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 20), children: [
    Text(L.t('My allowances'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
    if (d.isEmpty) Padding(padding: EdgeInsets.all(24), child: Text(L.t('No allowances assigned'))),
    for (final a in d) ListTile(contentPadding: EdgeInsets.zero, title: Text(a['name'], style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${a['calc_method'].toString().replaceAll('_', ' ')}${a['monthly_limit'] != null ? ' · limit ${inr(a['monthly_limit'])}/month' : ''}'), trailing: Text(inr(a['amount']), style: const TextStyle(fontWeight: FontWeight.w800)))]))));
  String _period(dynamic p) { try { return DateFormat('MMMM yyyy').format(DateTime.parse('$p-01')); } catch (_) { return '$p'; } }

  @override Widget build(BuildContext c) { final t = Theme.of(c); final muted = t.colorScheme.onSurfaceVariant; return Scaffold(body: Column(children: [
    PageTitle(L.t('Money'), sub: L.t('Salary, payslips & expenses')),
    Expanded(child: Loader<List>(key: ValueKey('m$k'), load: () async => [await Api.I.get('/me/expenses/summary'), await Api.I.get('/me/expenses'), await Api.I.get('/me/payslips').catchError((_) => [])], builder: (c, d, reload) {
      final s = d[0] as Map; final claims = d[1] as List; final slips = d[2] as List; final last = slips.isNotEmpty ? slips.first as Map : null;
      final gross = num.tryParse('${last?['gross'] ?? 0}') ?? 0, net = num.tryParse('${last?['net'] ?? 0}') ?? 0; final ded = gross - net;
      return ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(padding: const EdgeInsets.all(18), decoration: BoxDecoration(gradient: const LinearGradient(colors: [Brand.navy, Brand.navy3], begin: Alignment.topLeft, end: Alignment.bottomRight), borderRadius: BorderRadius.circular(22)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [Expanded(child: Text(last == null ? 'Net salary' : 'Net salary · ${_period(last['period'])}', style: const TextStyle(color: Colors.white70, fontSize: 12.5))), if (last != null) Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3), decoration: BoxDecoration(color: Colors.white.withValues(alpha: .16), borderRadius: BorderRadius.circular(20)), child: Text(L.t('Finalised'), style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)))]),
            const SizedBox(height: 4), Text(last == null ? '—' : inr(net), style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.5)),
            if (last != null) ...[const SizedBox(height: 12), ClipRRect(borderRadius: BorderRadius.circular(8), child: Row(children: [Expanded(flex: (net * 100 ~/ (gross == 0 ? 1 : gross)).clamp(1, 100).toInt(), child: Container(height: 8, color: Colors.white)), Expanded(flex: (100 - (net * 100 ~/ (gross == 0 ? 1 : gross))).clamp(1, 100).toInt(), child: Container(height: 8, color: Brand.orange2))])),
              const SizedBox(height: 6), Row(children: [Expanded(child: Text('Earnings ${inr(gross)}', style: const TextStyle(color: Colors.white70, fontSize: 11))), Text('Deductions ${inr(ded)}', style: const TextStyle(color: Colors.white70, fontSize: 11))])]
            else Padding(padding: EdgeInsets.only(top: 6), child: Text(L.t('Your payslip will appear here after payroll is finalised.'), style: TextStyle(color: Colors.white70, fontSize: 12))),
            const SizedBox(height: 14), Wrap(spacing: 8, runSpacing: 8, children: [
              if (last != null) FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: Brand.navy, minimumSize: const Size(0, 40), textStyle: const TextStyle(fontFamily: 'Roboto', fontWeight: FontWeight.w700)), onPressed: () => _open(c, last), icon: const Icon(Icons.download, size: 18), label: Text(L.t('Download PDF'))),
              OutlinedButton.icon(style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white38), minimumSize: const Size(0, 40)), onPressed: () => _payslips(c), icon: const Icon(Icons.history, size: 18), label: Text(L.t('All payslips')))])])),
        const SizedBox(height: 12),
        Row(children: [Expanded(child: Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Reimbursement due'), style: TextStyle(fontSize: 11.5, color: muted)), Text(inr(s['payable']), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800, color: Brand.warn))])))), const SizedBox(width: 10),
          Expanded(child: Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Paid to you'), style: TextStyle(fontSize: 11.5, color: muted)), Text(inr(s['paid']), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800, color: Brand.ok))]))))]),
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: () => _newClaim(c), icon: const Icon(Icons.photo_camera), label: Text(L.t('Add expense with bill photo'))),
        TextButton.icon(onPressed: () => _allowances(c), icon: const Icon(Icons.card_giftcard, size: 18), label: Text(L.t('My allowances'))),
        Section(L.t('My expenses')),
        Card(child: Column(children: [if (claims.isEmpty) Padding(padding: EdgeInsets.all(22), child: Text(L.t('No expense claims yet'))),
          for (final x in claims) ListTile(
            leading: IconBox(Icons.receipt_long, statusColor(x['status']), size: 40),
            title: Text(x['purpose'] ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
            subtitle: Text('${x['claim_no']} · ${dmy(x['expense_date'])} · ${x['attachments']} bill(s)${x['status'] == 'info_requested' ? '\n${x['review_comment']}' : ''}', style: TextStyle(fontSize: 12, color: muted)),
            trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [Text(inr(x['submitted_amount']), style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(height: 3), chip(x['status'])]),
            onTap: x['status'] == 'draft' || x['status'] == 'info_requested' ? () async { try { await Api.I.post('/me/expenses/${x['id']}/submit'); reload(); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } } : null)])),
      ]))]);
    })),
  ])); }

  Future<void> _newClaim(BuildContext c) async {
    final cats = List.from(await Api.I.get('/m/expense_categories')); final projects = List.from(await Api.I.get('/m/projects')); if (!c.mounted) return;
    final files = <File>[]; int? cat, project; DateTime date = DateTime.now(); final amount = TextEditingController(), purpose = TextEditingController(); bool busy = false;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('New expense claim'), style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)), const SizedBox(height: 10),
      Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 80, maxWidth: 2000); if (x != null) set(() => files.add(File(x.path))); }, icon: const Icon(Icons.photo_camera), label: Text(L.t('Camera')))), const SizedBox(width: 8),
        Expanded(child: OutlinedButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png'], allowMultiple: true); if (r != null) set(() => files.addAll(r.files.where((f) => f.path != null).map((f) => File(f.path!)))); }, icon: const Icon(Icons.upload_file), label: Text(L.t('Gallery / PDF'))))]),
      if (files.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${files.length} bill(s) attached')),
      Wrap(spacing: 6, children: [for (final x in cats) ChoiceChip(label: Text(x['name']), selected: cat == x['id'], onSelected: (_) => set(() => cat = x['id']))]),
      TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: L.t('Amount (₹)'))), const SizedBox(height: 8),
      DropdownButtonFormField<int>(value: project, decoration: InputDecoration(labelText: L.t('Project')), items: [for (final p in projects) DropdownMenuItem(value: p['id'] as int, child: Text(p['name']))], onChanged: (v) => set(() => project = v)), const SizedBox(height: 8),
      TextField(controller: purpose, decoration: InputDecoration(labelText: L.t('Purpose'), suffixIcon: MicButton(controller: purpose))),
      ListTile(title: Text('Date: ${dmy(ymd(date))}'), trailing: const Icon(Icons.calendar_today), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 90)), lastDate: DateTime.now(), initialDate: date); if (d != null) set(() => date = d); }),
      FilledButton(onPressed: busy ? null : () async { set(() => busy = true);
        try { final ids = <String>[]; for (final f in files) { ids.add((await Api.I.upload('/me/files?purpose=receipt', f))['id']); }
          await Api.I.post('/me/expenses', {'category_id': cat, 'project_id': project, 'expense_date': ymd(date), 'purpose': purpose.text, 'submitted_amount': double.tryParse(amount.text), 'attachment_file_ids': ids, 'submit': true}..removeWhere((k, v) => v == null));
          if (c.mounted) { Navigator.pop(c); toast(c, L.t('Claim submitted for approval')); } setState(() => k++);
        } catch (e) { toast(c, e.toString(), error: true); set(() => busy = false); } }, child: Text(busy ? 'Uploading…' : 'Submit claim'))])))));
  }
}
