import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

String _t(String hi, String en, [String? gu]) => L.lang.value == 'en' ? en : L.lang.value == 'gu' && gu != null ? gu : hi;
const _stColor = {'open': Brand.warn, 'returned': Brand.err, 'submitted': Brand.blue, 'approved': Brand.ok};
String _stLabel(String s) => {
  'open': _t('Baaki', 'To do', 'બાકી'), 'returned': _t('Wapas aaya', 'Returned', 'પાછું આવ્યું'), 'submitted': _t('Manager ke paas', 'With manager', 'મેનેજર પાસે'), 'approved': _t('Ho gaya ✓', 'Done ✓', 'થઈ ગયું ✓')}[s] ?? s;

/// "Aaj ka kaam": today's checklists for my designation (and any returned ones).
class MyChecklistsPage extends StatefulWidget { const MyChecklistsPage({super.key}); @override State<MyChecklistsPage> createState() => _MCState(); }
class _MCState extends State<MyChecklistsPage> {
  int k = 0;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(_t('Aaj ka kaam', 'My work today', 'આજનું કામ'))),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/me/checklists')), builder: (c, runs, _) => RefreshIndicator(onRefresh: () async => setState(() => k++),
      child: ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (runs.isEmpty) Card(child: ListTile(leading: const Icon(Icons.check_circle_outline, color: Brand.ok), title: Text(_t('Aaj koi checklist nahi hai', 'No checklist for today', 'આજે કોઈ checklist નથી')))),
        for (final r in runs) Card(child: ListTile(
          leading: IconBox(Icons.fact_check, _stColor[r['status']] ?? Brand.orange, size: 42),
          title: Text('${r['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text('${dmy(r['run_date'])} · ${_t('time', 'due', 'સમય')} ${'${r['due_time']}'.substring(0, 5)} · ${r['answered']}/${r['total']}${r['review_comment'] != null && r['status'] == 'returned' ? '\n${r['review_comment']}' : ''}'),
          isThreeLine: r['status'] == 'returned', trailing: chip(_stLabel('${r['status']}')),
          onTap: () async { await Navigator.push(c, MaterialPageRoute(builder: (_) => ChecklistRunPage(id: r['id']))); if (mounted) setState(() => k++); })),
      ]))]))));
}

class ChecklistRunPage extends StatefulWidget { final int id; const ChecklistRunPage({super.key, required this.id}); @override State<ChecklistRunPage> createState() => _CRState(); }
class _CRState extends State<ChecklistRunPage> {
  Map? run; bool busy = false; final nums = <int, TextEditingController>{}, txt = <int, TextEditingController>{};
  @override void initState() { super.initState(); load(); }
  Future<void> load() async { try { final r = Map.from(await Api.I.get('/checklists/runs/${widget.id}')); _fill(r); if (mounted) setState(() => run = r); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } }
  void _fill(Map r) { for (final i in List.from(r['items'])) { nums.putIfAbsent(i['id'], () => TextEditingController(text: i['value_num'] == null ? '' : '${i['value_num']}'.replaceAll(RegExp(r'\.0+$'), ''))); txt.putIfAbsent(i['id'], () => TextEditingController(text: i['value_text'] ?? '')); } }
  bool get locked => run == null || !['open', 'returned'].contains(run!['status']);

  Future<void> answer(Map i, String status, {String? fileId}) async {
    String? remark = i['remark'];
    if (status == 'pending' || status == 'issue') {
      final t = TextEditingController(text: remark ?? '');
      remark = await showDialog<String>(context: context, builder: (d) => AlertDialog(title: Text(status == 'issue' ? _t('Kya problem hai?', 'What is the problem?', 'શું તકલીફ છે?') : _t('Kyun baaki hai?', 'Why pending?', 'કેમ બાકી?')),
        content: TextField(controller: t, maxLines: 3, autofocus: true), actions: [TextButton(onPressed: () => Navigator.pop(d), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(d, t.text.trim()), child: Text(L.t('Save')))]));
      if (remark == null || remark.isEmpty) return;
    }
    final v = double.tryParse(nums[i['id']]!.text.trim());
    if (status == 'done' && i['kind'] == 'number' && v == null) { toast(context, _t('Pehle reading likhein', 'Enter the reading first', 'પહેલાં reading લખો'), error: true); return; }
    setState(() => busy = true);
    try {
      final r = Map.from(await Api.I.post('/me/checklists/${widget.id}/items/${i['id']}', {'status': status, if (v != null) 'value_num': v, if (txt[i['id']]!.text.trim().isNotEmpty) 'value_text': txt[i['id']]!.text.trim(),
        if (fileId != null) 'file_id': fileId, if (status == 'pending' || status == 'issue') 'remark': remark}));
      if (mounted) setState(() => run = r);
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> photo(Map i) async {
    final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 65, maxWidth: 1400); if (x == null) return;
    setState(() => busy = true);
    try { final f = await Api.I.upload('/me/files?purpose=task', File(x.path)); await answer(i, i['status'] == 'not_started' ? 'done' : i['status'], fileId: f['id']); }
    catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> submit() async {
    setState(() => busy = true);
    try {
      final r = Map.from(await Api.I.post('/me/checklists/${widget.id}/submit'));
      if (!mounted) return; setState(() => run = r);
      toast(context, r['status'] == 'approved' ? _t('Ho gaya ✓ Shabash!', 'Done ✓ Well done!', 'થઈ ગયું ✓') : _t('Manager ko bhej diya', 'Sent to your manager', 'મેનેજરને મોકલ્યું'));
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }

  Widget item(Map i, int n) {
    final st = '${i['status']}'; final col = {'done': Brand.ok, 'issue': Brand.err, 'pending': Brand.warn}[st];
    Widget pick(String s, String l, Color c) => ChoiceChip(label: Text(l), selected: st == s, selectedColor: c.withValues(alpha: .18), onSelected: locked || busy ? null : (_) => answer(i, s));
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: col ?? Colors.black12, width: col == null ? 1 : 1.6)), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [CircleAvatar(radius: 13, backgroundColor: col ?? Brand.navy2, child: Text('${n + 1}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700))), const SizedBox(width: 10),
        Expanded(child: Text('${i['title']}${i['required'] == true ? '' : ' (${_t('zaruri nahi', 'optional', 'જરૂરી નથી')})'}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)))]),
      if (i['instructions'] != null) Padding(padding: const EdgeInsets.only(top: 4, left: 36), child: Text('${i['instructions']}', style: const TextStyle(fontSize: 12.5, color: Colors.black54))),
      if (i['kind'] == 'number') Padding(padding: const EdgeInsets.only(top: 8), child: TextField(controller: nums[i['id']], enabled: !locked, keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: _t('Reading', 'Reading', 'Reading'), suffixText: i['unit'], isDense: true, helperText: i['min_value'] != null || i['max_value'] != null ? '${_t('Sahi range', 'OK range', 'સાચી range')}: ${i['min_value'] ?? '…'} – ${i['max_value'] ?? '…'}' : null))),
      if (i['kind'] == 'text') Padding(padding: const EdgeInsets.only(top: 8), child: TextField(controller: txt[i['id']], enabled: !locked, maxLines: 2, decoration: InputDecoration(labelText: _t('Likhein', 'Write', 'લખો'), isDense: true))),
      const SizedBox(height: 8),
      Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
        pick('done', _t('Ho gaya', 'Done', 'થઈ ગયું'), Brand.ok), pick('pending', _t('Baaki', 'Pending', 'બાકી'), Brand.warn), pick('issue', _t('Problem', 'Issue', 'તકલીફ'), Brand.err),
        if (i['required'] != true) pick('na', 'N/A', Colors.grey),
        if (i['evidence'] != 'none') OutlinedButton.icon(onPressed: locked || busy ? null : () => photo(i), icon: Icon(i['file_id'] != null ? Icons.check_circle : Icons.photo_camera, size: 18, color: i['file_id'] != null ? Brand.ok : null),
          label: Text(i['file_id'] != null ? _t('Photo lag gayi', 'Photo added', 'ફોટો ઉમેર્યો') : i['evidence'] == 'required' ? _t('Photo zaruri', 'Photo required', 'ફોટો જરૂરી') : _t('Photo', 'Photo', 'ફોટો'))),
      ]),
      if (i['remark'] != null && '${i['remark']}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('📝 ${i['remark']}', style: TextStyle(color: col ?? Colors.black87, fontSize: 13))),
      if (i['posted_ref'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('→ ${'${i['posted_ref']}'.startsWith('vehicle') ? _t('Gaadi ke log me chadh gaya', 'Saved to the vehicle log', 'ગાડીના log માં') : _t('Stock me ghata diya', 'Stock updated', 'Stock update')}', style: const TextStyle(color: Brand.ok, fontSize: 12.5))),
    ])));
  }

  @override Widget build(BuildContext c) {
    final r = run;
    return Scaffold(appBar: AppBar(title: Text(r == null ? '…' : '${r['name']}')),
      bottomNavigationBar: r == null || locked ? null : SafeArea(child: Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 12), child: FilledButton.icon(onPressed: busy ? null : submit, icon: const Icon(Icons.send), label: Text(_t('Jama karein (Submit)', 'Submit', 'જમા કરો'))))),
      body: r == null ? const Center(child: CircularProgressIndicator()) : ListView(padding: const EdgeInsets.all(12), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Card(color: (_stColor[r['status']] ?? Brand.orange).withValues(alpha: .1), child: ListTile(leading: Icon(Icons.info_outline, color: _stColor[r['status']]), title: Text(_stLabel('${r['status']}'), style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text('${dmy(r['run_date'])} · ${_t('time', 'due', 'સમય')} ${'${r['due_time']}'.substring(0, 5)}${r['review_comment'] != null ? '\n${_t('Manager', 'Manager', 'મેનેજર')}: ${r['review_comment']}' : ''}'))),
        for (var n = 0; n < List.from(r['items']).length; n++) item(List.from(r['items'])[n], n),
        const SizedBox(height: 70),
      ]))]));
  }
}
