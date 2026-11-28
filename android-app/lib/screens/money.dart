import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:file_picker/file_picker.dart';
import 'package:open_filex/open_filex.dart';
import '../core/api.dart';
import 'common.dart';

class MoneyScreen extends StatefulWidget { final String? start; const MoneyScreen({super.key, this.start}); @override State<MoneyScreen> createState() => _S(); }
class _S extends State<MoneyScreen> with SingleTickerProviderStateMixin {
  late final tabs = TabController(length: 3, vsync: this); int k = 0;
  @override void didUpdateWidget(MoneyScreen o) { super.didUpdateWidget(o); if (widget.start == 'payslips') tabs.index = 1; if (widget.start == 'new' && o.start != 'new') WidgetsBinding.instance.addPostFrameCallback((_) => _newClaim(context)); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Money'), bottom: TabBar(controller: tabs, labelColor: Colors.white, unselectedLabelColor: Colors.white70, tabs: const [Tab(text: 'Expenses'), Tab(text: 'Payslips'), Tab(text: 'Allowances')])),
    floatingActionButton: FloatingActionButton.extended(onPressed: () => _newClaim(c), icon: const Icon(Icons.photo_camera), label: const Text('New claim')),
    body: TabBarView(controller: tabs, children: [
      Loader<List>(key: ValueKey('e$k'), load: () async => [await Api.I.get('/me/expenses/summary'), await Api.I.get('/me/expenses')], builder: (c, d, reload) { final s = d[0] as Map; return ListView(padding: const EdgeInsets.all(12), children: [
        Wrap(spacing: 8, runSpacing: 8, children: [for (final e in {'Submitted': s['submitted'], 'Approved': s['approved'], 'Paid': s['paid'], 'Awaiting payment': s['payable']}.entries) SizedBox(width: 160, child: Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(e.key, style: const TextStyle(fontSize: 12)), Text(inr(e.value), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700))]))))]),
        for (final x in d[1] as List) Card(child: ListTile(title: Text(x['purpose']), subtitle: Text('${x['claim_no']} · ${dmy(x['expense_date'])} · ${x['attachments']} bill(s)${x['status'] == 'info_requested' ? '\n${x['review_comment']}' : ''}'),
          trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [Text(inr(x['submitted_amount']), style: const TextStyle(fontWeight: FontWeight.w700)), chip(x['status'])]),
          onTap: x['status'] == 'draft' || x['status'] == 'info_requested' ? () async { try { await Api.I.post('/me/expenses/${x['id']}/submit'); reload(); } catch (e) { toast(c, e.toString(), error: true); } } : null))]); }),
      Loader<List>(load: () async => List.from(await Api.I.get('/me/payslips')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [
        if (d.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Text('Payslips appear here once payroll is finalized.')),
        for (final s in d) Card(child: ListTile(leading: const Icon(Icons.description_outlined, color: Colors.green), title: Text(s['period']), subtitle: Text('Gross ${inr(s['gross'])} · Net ${inr(s['net'])}'),
          trailing: IconButton(icon: const Icon(Icons.download), onPressed: () async { try { final p = await Api.I.download('/payslips/${s['id']}.pdf', 'Payslip-${s['period']}.pdf'); await OpenFilex.open(p); } catch (e) { toast(c, e.toString(), error: true); } })))])),
      Loader<List>(load: () async => List.from(await Api.I.get('/me/allowances')), builder: (c, d, _) => ListView(padding: const EdgeInsets.all(12), children: [
        for (final a in d) Card(child: ListTile(title: Text(a['name']), subtitle: Text('${a['calc_method'].toString().replaceAll('_', ' ')}${a['monthly_limit'] != null ? ' · limit ${inr(a['monthly_limit'])}/month' : ''}'), trailing: Text(inr(a['amount']), style: const TextStyle(fontWeight: FontWeight.w700))))])),
    ]));

  Future<void> _newClaim(BuildContext c) async {
    final cats = List.from(await Api.I.get('/m/expense_categories')); final projects = List.from(await Api.I.get('/m/projects')); if (!c.mounted) return;
    final files = <File>[]; int? cat, project; DateTime date = DateTime.now(); final amount = TextEditingController(), purpose = TextEditingController(); bool busy = false;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('New expense claim', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)), const SizedBox(height: 10),
      Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () async { final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 80, maxWidth: 2000); if (x != null) set(() => files.add(File(x.path))); }, icon: const Icon(Icons.photo_camera), label: const Text('Camera'))), const SizedBox(width: 8),
        Expanded(child: OutlinedButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png'], allowMultiple: true); if (r != null) set(() => files.addAll(r.files.where((f) => f.path != null).map((f) => File(f.path!)))); }, icon: const Icon(Icons.upload_file), label: const Text('Gallery / PDF')))]),
      if (files.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${files.length} bill(s) attached')),
      Wrap(spacing: 6, children: [for (final x in cats) ChoiceChip(label: Text(x['name']), selected: cat == x['id'], onSelected: (_) => set(() => cat = x['id']))]),
      TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Amount (₹)')), const SizedBox(height: 8),
      DropdownButtonFormField<int>(value: project, decoration: const InputDecoration(labelText: 'Project'), items: [for (final p in projects) DropdownMenuItem(value: p['id'] as int, child: Text(p['name']))], onChanged: (v) => set(() => project = v)), const SizedBox(height: 8),
      TextField(controller: purpose, decoration: const InputDecoration(labelText: 'Purpose')),
      ListTile(title: Text('Date: ${dmy(ymd(date))}'), trailing: const Icon(Icons.calendar_today), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 90)), lastDate: DateTime.now(), initialDate: date); if (d != null) set(() => date = d); }),
      FilledButton(onPressed: busy ? null : () async { set(() => busy = true);
        try { final ids = <String>[]; for (final f in files) { ids.add((await Api.I.upload('/me/files?purpose=receipt', f))['id']); }
          await Api.I.post('/me/expenses', {'category_id': cat, 'project_id': project, 'expense_date': ymd(date), 'purpose': purpose.text, 'submitted_amount': double.tryParse(amount.text), 'attachment_file_ids': ids, 'submit': true}..removeWhere((k, v) => v == null));
          if (c.mounted) { Navigator.pop(c); toast(c, 'Claim submitted for approval'); } setState(() => k++);
        } catch (e) { toast(c, e.toString(), error: true); set(() => busy = false); } }, child: Text(busy ? 'Uploading…' : 'Submit claim'))])))));
  }
}
