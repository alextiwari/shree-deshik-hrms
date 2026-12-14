import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #16 — overtime approval: managers approve / reject team overtime; everyone sees the status of own overtime.
String _hm(dynamic m) { final n = (m as num?)?.toInt() ?? 0; return '${n ~/ 60}h ${(n % 60).toString().padLeft(2, '0')}m'; }

class OvertimePage extends StatefulWidget {
  final bool team; const OvertimePage({super.key, this.team = false});
  @override State<OvertimePage> createState() => _OtState();
}

class _OtState extends State<OvertimePage> {
  @override Widget build(BuildContext c) => DefaultTabController(length: widget.team ? 2 : 1, child: Scaffold(
    appBar: AppBar(title: Text(L.t('Overtime')), bottom: widget.team ? TabBar(tabs: [Tab(text: L.t('Team – waiting')), Tab(text: L.t('My overtime'))]) : null),
    body: widget.team ? TabBarView(children: [_team(), _mine()]) : _mine()));

  Widget _status(Map r) {
    final s = r['ot_status']; final col = s == 'approved' ? Brand.ok : s == 'rejected' ? Colors.red : Brand.warn;
    final t = s == 'approved' ? L.t('Approved') : s == 'rejected' ? L.t('Not approved') : L.t('Waiting');
    return Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: col.withOpacity(.12), borderRadius: BorderRadius.circular(8)), child: Text(t, style: TextStyle(color: col, fontWeight: FontWeight.w700, fontSize: 12)));
  }

  Widget _mine() => Loader<List>(load: () async => List.from(await Api.I.get('/me/overtime')), builder: (c, rows, _) => ListView(padding: const EdgeInsets.all(14), children: [
    if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No overtime yet.'), textAlign: TextAlign.center)),
    for (final r in rows) Card(child: ListTile(
      title: Text('${'${r['work_date']}'.substring(0, 10)} · ${_hm(r['overtime_minutes'])}', style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text([r['ot_reason'], r['ot_note']].where((x) => x != null && '$x'.isNotEmpty).join('\n')),
      trailing: _status(r))),
  ]));

  Widget _team() => Loader<Map>(load: () async => Map.from(await Api.I.get('/overtime?status=pending')), builder: (c, d, reload) {
    final rows = List.from(d['rows'] ?? []);
    return ListView(padding: const EdgeInsets.all(14), children: [
      if (d['needs_approval'] != true) Card(color: const Color(0xFFFFF4E0), child: Padding(padding: const EdgeInsets.all(12), child: Text(L.t('Approval is switched off: overtime with a reason is paid.')))),
      if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('Nothing waiting.'), textAlign: TextAlign.center)),
      for (final r in rows) Card(child: Padding(padding: const EdgeInsets.fromLTRB(14, 10, 8, 6), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${r['name']}'.trim(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
        Text('${'${r['work_date']}'.substring(0, 10)} · ${_hm(r['overtime_minutes'])}', style: const TextStyle(color: Colors.grey)),
        if (r['ot_reason'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('“${r['ot_reason']}”')),
        if (r['closed'] == true) Text(L.t('Salary final'), style: const TextStyle(color: Colors.grey))
        else Row(mainAxisAlignment: MainAxisAlignment.end, children: [
          TextButton.icon(icon: const Icon(Icons.close, color: Colors.red), label: Text(L.t('Not approve')), onPressed: () => _reject(c, r, reload)),
          FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), icon: const Icon(Icons.check), label: Text(L.t('Approve')), onPressed: () => _decide(c, [r['id']], 'approved', null, reload)),
        ]),
      ]))),
    ]);
  });

  Future<void> _decide(BuildContext c, List ids, String decision, String? note, VoidCallback reload) async {
    try { await Api.I.post('/overtime/decide', {'ids': ids, 'decision': decision, if (note != null) 'note': note}); if (mounted) toast(context, L.t('Saved')); reload(); }
    catch (e) { if (mounted) toast(context, '$e'); }
  }
  Future<void> _reject(BuildContext c, Map r, VoidCallback reload) async {
    final t = TextEditingController();
    final ok = await showDialog<bool>(context: c, builder: (d) => AlertDialog(title: Text(L.t('Why not approved?')),
      content: TextField(controller: t, maxLines: 3, decoration: InputDecoration(hintText: L.t('The employee will see this'))),
      actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(L.t('Save')))]));
    if (ok == true && t.text.trim().isNotEmpty && c.mounted) await _decide(c, [r['id']], 'rejected', t.text.trim(), reload);
  }
}
