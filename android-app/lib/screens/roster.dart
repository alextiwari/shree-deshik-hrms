import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #14 — my duty roster for the next two weeks (shift, site, off days; changed days are marked).
class MyRosterPage extends StatelessWidget {
  const MyRosterPage({super.key});
  static const _days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('My roster'))), body: Loader<List>(load: () async => List.from(await Api.I.get('/me/roster?days=14')), builder: (c, rows, _) => ListView(padding: const EdgeInsets.all(14), children: [
    for (final r in rows) Card(child: ListTile(
      leading: CircleAvatar(backgroundColor: r['off'] == true ? Colors.red.shade50 : Brand.blue.withOpacity(.1), child: Text('${r['date']}'.substring(8), style: TextStyle(fontWeight: FontWeight.w800, color: r['off'] == true ? Colors.red : Brand.navy))),
      title: Text(r['off'] == true ? L.t('Off') : '${r['shift'] ?? '—'}${r['start'] != null ? '  ${r['start']}–${r['end']}' : ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text([L.t(_days[DateTime.parse('${r['date']}').weekday % 7]), if (r['site'] != null) '${r['site']}', if (r['note'] != null) '${r['note']}'].join(' · ')),
      trailing: r['changed'] == true ? Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: Brand.orange.withOpacity(.12), borderRadius: BorderRadius.circular(8)), child: Text(L.t('Changed'), style: const TextStyle(color: Brand.orange, fontSize: 12, fontWeight: FontWeight.w700))) : null)),
  ])));
}
