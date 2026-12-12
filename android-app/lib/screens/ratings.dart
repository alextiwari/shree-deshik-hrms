import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #30 — monthly rating: managers rate their team (1–5 stars + note), everyone sees own ratings.
String _month() => DateTime.now().toUtc().add(const Duration(hours: 5, minutes: 30)).toIso8601String().substring(0, 7);

class RatingsPage extends StatefulWidget {
  final bool team; const RatingsPage({super.key, this.team = false});
  @override State<RatingsPage> createState() => _RatingsState();
}

class _RatingsState extends State<RatingsPage> {
  late String month = _month();
  @override Widget build(BuildContext c) => DefaultTabController(length: widget.team ? 2 : 1, child: Scaffold(
    appBar: AppBar(title: Text(L.t('Monthly rating')), bottom: widget.team ? TabBar(tabs: [Tab(text: L.t('Rate my team')), Tab(text: L.t('My ratings'))]) : null),
    body: widget.team ? TabBarView(children: [_team(), _mine()]) : _mine()));

  Widget _mine() => Loader<List>(load: () async => List.from(await Api.I.get('/me/ratings')), builder: (c, rows, _) => ListView(padding: const EdgeInsets.all(14), children: [
    if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No rating yet.'), textAlign: TextAlign.center)),
    for (final r in rows) Card(child: ListTile(title: Text('${r['month']}', style: const TextStyle(fontWeight: FontWeight.w800)),
      subtitle: (r['note'] ?? '').toString().isEmpty ? null : Text('${r['note']}'),
      trailing: Text('★' * (r['rating'] as int) + '☆' * (5 - (r['rating'] as int)), style: const TextStyle(color: Color(0xFFF5A623), fontSize: 18)))),
  ]));

  Widget _team() => Loader<Map>(key: ValueKey(month), load: () async => Map.from(await Api.I.get('/ratings?month=$month')), builder: (c, d, reload) {
    final rows = List.from(d['rows'] ?? []);
    return ListView(padding: const EdgeInsets.all(14), children: [
      Row(children: [
        OutlinedButton.icon(icon: const Icon(Icons.calendar_month), label: Text(month), onPressed: () async {
          final p = await showDatePicker(context: c, initialDate: DateTime.parse('$month-01'), firstDate: DateTime(2024), lastDate: DateTime.now());
          if (p != null) setState(() => month = p.toIso8601String().substring(0, 7));
        }),
        const SizedBox(width: 10), Text('${d['rated']}/${rows.length} ${L.t('rated')}', style: const TextStyle(color: Colors.grey)),
      ]),
      const SizedBox(height: 8),
      if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No team members found.'), textAlign: TextAlign.center)),
      for (final r in rows) Card(child: ListTile(
        title: Text('${r['name']}'.trim(), style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text([r['designation'], r['department'], if ((r['note'] ?? '').toString().isNotEmpty) '“${r['note']}”'].whereType<Object>().join(' · ')),
        trailing: Text(r['rating'] == null ? L.t('Rate') : '★' * (r['rating'] as int), style: TextStyle(color: r['rating'] == null ? Brand.orange : const Color(0xFFF5A623), fontSize: 16, fontWeight: FontWeight.w700)),
        onTap: () => _rate(c, r, reload))),
    ]);
  });

  Future<void> _rate(BuildContext c, Map r, VoidCallback reload) async {
    int stars = (r['rating'] as int?) ?? 0; final note = TextEditingController(text: r['note'] ?? '');
    final ok = await showDialog<bool>(context: c, builder: (d) => StatefulBuilder(builder: (d, set) => AlertDialog(
      title: Text('${r['name']}'.trim()),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [for (var s = 1; s <= 5; s++) IconButton(onPressed: () => set(() => stars = s), icon: Icon(s <= stars ? Icons.star : Icons.star_border, color: const Color(0xFFF5A623), size: 32))]),
        TextField(controller: note, maxLines: 3, decoration: InputDecoration(labelText: L.t('Short note (needed for 1–2 stars)'))),
      ]),
      actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: stars == 0 ? null : () => Navigator.pop(d, true), child: Text(L.t('Save')))])));
    if (ok != true) return;
    try { await Api.I.put('/ratings', {'employee_id': r['id'], 'month': month, 'rating': stars, if (note.text.trim().isNotEmpty) 'note': note.text.trim()}); if (mounted) toast(context, L.t('Saved')); reload(); }
    catch (e) { if (mounted) toast(context, '$e'); }
  }
}
