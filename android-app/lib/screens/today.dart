// "Aaj ka kaam" – the same list as the website's Today page (GET /me/today): a summary card for the home
// screens and a full page with one-tap Call / WhatsApp / Verified / Deposited.
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';
import 'crm.dart';
import 'bookings.dart';
import 'tasks.dart';

const _ic = {'tasks': Icons.checklist_rounded, 'followups': Icons.phone_in_talk_rounded, 'visits': Icons.location_on_rounded, 'dues': Icons.currency_rupee_rounded, 'verify': Icons.verified_user_rounded,
  'deposit': Icons.account_balance_rounded, 'waiting': Icons.hourglass_bottom_rounded, 'bounced': Icons.cancel_rounded, 'on_leave': Icons.flight_takeoff_rounded, 'missed': Icons.alarm_off_rounded, 'papers': Icons.description_rounded};
const _col = {'tasks': Color(0xFF0F1B2D), 'followups': Color(0xFF2F6FD1), 'visits': Color(0xFF7B4FD1), 'dues': Color(0xFFE97039), 'verify': Color(0xFF1F9D55), 'deposit': Color(0xFF1F9D55),
  'waiting': Color(0xFFD99000), 'bounced': Color(0xFFD23B3B), 'on_leave': Color(0xFF8A94A6), 'missed': Color(0xFFD99000), 'papers': Color(0xFFD23B3B)};
String _d(dynamic v) { final t = DateTime.tryParse('${v ?? ''}'); return t == null ? '' : DateFormat('d MMM').format(t.toLocal()); }
String _dt(dynamic v) { final t = DateTime.tryParse('${v ?? ''}'); return t == null ? '' : DateFormat('d MMM, h:mm a').format(t.toLocal()); }
String _p10(dynamic p) { final s = '${p ?? ''}'.replaceAll(RegExp(r'\D'), ''); return s.length >= 10 ? s.substring(s.length - 10) : s; }

/// Summary card on the home screen – shows only when there is something to do.
class TodayCard extends StatefulWidget { const TodayCard({super.key}); @override State<TodayCard> createState() => _TodayCardS(); }
class _TodayCardS extends State<TodayCard> {
  Map? d;
  @override void initState() { super.initState(); load(); }
  Future<void> load() async { try { final r = await Api.I.get('/me/today'); if (mounted) setState(() => d = Map.from(r)); } catch (_) {} }
  @override Widget build(BuildContext c) {
    final secs = ((d?['sections'] as List?) ?? []).map((e) => Map.from(e)).where((s) => (s['count'] ?? 0) > 0 && s['key'] != 'on_leave').toList();
    if (d == null || secs.isEmpty) return const SizedBox.shrink();
    final total = secs.fold<int>(0, (a, s) => a + ((s['count'] ?? 0) as num).toInt());
    return Padding(padding: const EdgeInsets.only(bottom: 12), child: Card(clipBehavior: Clip.antiAlias, child: InkWell(onTap: () async { await Navigator.push(c, MaterialPageRoute(builder: (_) => const TodayPage())); load(); },
      child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [Container(width: 36, height: 36, decoration: BoxDecoration(color: Brand.orange, borderRadius: BorderRadius.circular(11)), child: const Icon(Icons.wb_sunny_rounded, color: Colors.white, size: 20)), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Today – my work'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)), Text('$total ${L.t('things to do today')}', style: TextStyle(fontSize: 12.5, color: Theme.of(c).colorScheme.onSurfaceVariant))])),
          const Icon(Icons.chevron_right)]),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [for (final s in secs) Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6), decoration: BoxDecoration(color: (_col[s['key']] ?? Brand.orange).withValues(alpha: .1), borderRadius: BorderRadius.circular(20)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(_ic[s['key']] ?? Icons.circle, size: 15, color: _col[s['key']]), const SizedBox(width: 5), Text('${s['count']} ${L.t('${s['title']}')}', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: _col[s['key']]))]))]),
      ])))));
  }
}

class TodayPage extends StatefulWidget { const TodayPage({super.key}); @override State<TodayPage> createState() => _TodayPageS(); }
class _TodayPageS extends State<TodayPage> {
  int k = 0; String co = Brand.company;
  Future<void> act(String url, Map body, String msg) async { try { await Api.I.post(url, body); if (mounted) { toast(context, L.t(msg)); setState(() => k++); } } catch (e) { if (mounted) toast(context, '$e', error: true); } }
  String today() => DateFormat('yyyy-MM-dd').format(DateTime.now());

  Widget btns(String phone, String text) { final p = _p10(phone); if (p.length != 10) return const SizedBox.shrink();
    return Row(mainAxisSize: MainAxisSize.min, children: [
      SizedBox(width: 38, height: 38, child: IconButton.filledTonal(tooltip: L.t('Call'), onPressed: () => callNo(p), icon: const Icon(Icons.call, size: 18))), const SizedBox(width: 6),
      SizedBox(width: 38, height: 38, child: IconButton.filled(tooltip: 'WhatsApp', style: IconButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () => waNo(p, text), icon: waIcon(size: 18)))]); }

  Widget item(BuildContext c, Map s, Map x) {
    final key = s['key']; final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    Widget tile(String title, String sub, {Widget? trail, VoidCallback? onTap, String? tag, bool red = false}) => InkWell(onTap: onTap, child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10), child: Row(children: [
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
        if (sub.isNotEmpty) Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: muted)),
        if (tag != null) Padding(padding: const EdgeInsets.only(top: 3), child: Text(tag, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: red ? Colors.red.shade700 : const Color(0xFF8A5300))))])),
      if (trail != null) trail])));
    final amt = x['balance'] ?? x['amount'];
    switch (key) {
      case 'tasks': return tile('${x['title']}', '${x['project'] ?? ''}', tag: x['due_date'] == null ? null : _d(x['due_date']), red: x['priority'] == 'urgent' || x['priority'] == 'high', onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const TasksPage())));
      case 'followups': return tile('${x['name']}', '${x['project'] ?? ''}', tag: '${x['late'] == true ? '${L.t('Late')} · ' : ''}${_dt(x['next_followup_at'])}', red: x['late'] == true, onTap: () => open(c, LeadPage(id: x['id'])), trail: btns('${x['phone']}', 'Namaste ${x['name']}, $co se baat kar rahe hain.'));
      case 'visits': return tile('${x['name']}', '${x['project'] ?? ''}', tag: _dt(x['visit_at']), onTap: () => open(c, LeadPage(id: x['lead_id'])), trail: btns('${x['phone']}', 'Namaste ${x['name']}, aaj ki site visit ke liye $co aapka intezaar kar raha hai.'));
      case 'dues': return tile('${x['buyer_name']}  ${inr(amt)}', '${x['project']} · ${x['unit']} · ${x['stage']}', tag: (x['late_days'] ?? 0) > 0 ? '${x['late_days']} ${L.t('days late')}' : '${L.t('Due')} ${_d(x['due_date'])}', red: (x['late_days'] ?? 0) > 0,
          onTap: () => open(c, BookingDetailPage(id: x['id'], title: '${x['buyer_name']}')),
          trail: btns('${x['phone']}', 'Namaste ${x['buyer_name']}, aapke unit ${x['unit']} (${x['project']}) ki kisht "${x['stage']}" ke ${inr(amt)} ${(x['late_days'] ?? 0) > 0 ? 'baki hain' : '${_d(x['due_date'])} ko due hain'}. Kripya jama karke UTR bhejiye. – $co'));
      case 'verify': return tile('${x['buyer_name']}  ${inr(amt)}', '${x['receipt_no']} · ${x['mode']} · ${_d(x['paid_on'])}', onTap: () => open(c, BookingDetailPage(id: x['booking_id'], title: '${x['buyer_name']}')),
          trail: FilledButton(onPressed: () => act('/crm/receipts/${x['id']}/verify', {}, 'Verified'), child: Text(L.t('Seen in bank'))));
      case 'deposit': return tile('${x['buyer_name']}  ${inr(amt)}', '${'${x['kind']}'.toUpperCase()} ${x['instrument_no'] ?? ''} · ${_d(x['instrument_date'])}', onTap: () => open(c, BookingDetailPage(id: x['booking_id'], title: '${x['buyer_name']}')),
          trail: OutlinedButton(onPressed: () => act('/crm/cheques/${x['id']}/deposit', {'deposited_on': today()}, 'Marked as deposited'), child: Text(L.t('Deposited'))));
      case 'waiting': return tile('${x['buyer_name']}  ${inr(amt)}', '${L.t('Cheque')} ${x['instrument_no'] ?? ''} · ${_d(x['deposited_on'])}', trail: FilledButton(onPressed: () => act('/crm/cheques/${x['id']}/clear', {'cleared_on': today()}, 'Cleared'), child: Text(L.t('Cleared'))));
      case 'bounced': return tile('${x['buyer_name']}  ${inr(amt)}', '${x['instrument_no'] != null ? '${L.t('Cheque')} ${x['instrument_no']} · ' : ''}${x['reason'] ?? ''}', red: true,
          trail: btns('${x['phone']}', 'Namaste ${x['buyer_name']}, aapka ${inr(amt)} ka payment${x['instrument_no'] != null ? ' (cheque ${x['instrument_no']})' : ''} bank se wapas aa gaya hai. Kripya dobara payment kar dijiye. – $co'));
      case 'on_leave': return tile('${x['name']}', '${x['request_kind']}'.replaceAll('_', ' '), tag: '${L.t('till')} ${_d(x['to_date'])}');
      case 'missed': return tile('${x['name']}', '', tag: _d(x['work_date']));
      case 'papers': return tile('${x['name']}', '${x['doc_type']}', tag: _d(x['expiry_date']), red: true);
    }
    return const SizedBox.shrink();
  }

  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Today – my work'))), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/me/today')), builder: (c, d, reload) {
    final secs = ((d['sections'] as List?) ?? []).map((e) => Map.from(e)).toList();
    final chips = <Widget>[
      if ((d['leave_pending'] ?? 0) > 0) _chip(Icons.flight_takeoff, '${d['leave_pending']} ${L.t('leave requests')}', const Color(0xFF8A5300)),
      if ((d['team_followups_late'] ?? 0) > 0) _chip(Icons.phone_missed, '${d['team_followups_late']} ${L.t('team follow-ups late')}', const Color(0xFF8A5300)),
      if ((d['leads_unassigned'] ?? 0) > 0) _chip(Icons.person_add_alt, '${d['leads_unassigned']} ${L.t('leads not given to anyone')}', const Color(0xFF1D4F91)),
      if ((d['team_tasks_late'] ?? 0) > 0) _chip(Icons.checklist, '${d['team_tasks_late']} ${L.t('team tasks late')}', const Color(0xFF8A5300))];
    return ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 30), children: [
      if (chips.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 10), child: Wrap(spacing: 6, runSpacing: 6, children: chips)),
      for (final s in secs) Padding(padding: const EdgeInsets.only(bottom: 12), child: Card(clipBehavior: Clip.antiAlias, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(height: 3, color: _col[s['key']] ?? Brand.orange),
        Padding(padding: const EdgeInsets.fromLTRB(14, 12, 14, 8), child: Row(children: [Icon(_ic[s['key']] ?? Icons.circle, color: _col[s['key']], size: 20), const SizedBox(width: 8),
          Expanded(child: Text(L.t('${s['title']}'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
          if ((s['total'] ?? 0) > 0) Padding(padding: const EdgeInsets.only(right: 8), child: Text(crs(s['total']), style: const TextStyle(fontWeight: FontWeight.w700))),
          Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: _col[s['key']] ?? Brand.orange, borderRadius: BorderRadius.circular(20)), child: Text('${s['count']}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 12)))])),
        if ((s['late'] ?? 0) > 0) Container(color: Colors.red.shade50, padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6), child: Text('${s['late']} ${L.t('are late – call these first')}', style: TextStyle(color: Colors.red.shade800, fontWeight: FontWeight.w700, fontSize: 12.5))),
        if ((s['items'] as List).isEmpty) Padding(padding: const EdgeInsets.fromLTRB(14, 4, 14, 14), child: Row(children: [const Icon(Icons.check_circle, color: Color(0xFF1F9D55), size: 18), const SizedBox(width: 6), Text(L.t('Nothing pending'))])),
        for (final x in (s['items'] as List)) ...[const Divider(height: 1), item(c, s, Map.from(x))],
      ]))),
    ]);
  }));
  Widget _chip(IconData i, String t, Color col) => Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7), decoration: BoxDecoration(color: col.withValues(alpha: .1), borderRadius: BorderRadius.circular(20)),
    child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(i, size: 15, color: col), const SizedBox(width: 5), Text(t, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: col))]));
}

// ---------------------------------------------------------------- festivals: festive banner + calendar
const _season = {'christmas': [Color(0xFF7A1D1D), Color(0xFF166534)], 'newyear': [Color(0xFF0F1B2D), Color(0xFFE97039)], 'diwali': [Color(0xFF7C2D12), Color(0xFFF59E0B)], 'holi': [Color(0xFFDB2777), Color(0xFF22C55E)],
  'navratri': [Color(0xFF9D174D), Color(0xFFEAB308)], 'uttarayan': [Color(0xFF0369A1), Color(0xFFE97039)], 'eid': [Color(0xFF064E3B), Color(0xFF15803D)], 'national': [Color(0xFFEA580C), Color(0xFF15803D)]};
String _fname(Map x) => L.lang.value == 'en' ? '${x['name']}' : '${x['name_hi'] ?? x['name']}';

/// Festive greeting + next festivals on the home screens (only when there is something to show).
class FestivalBanner extends StatefulWidget { const FestivalBanner({super.key}); @override State<FestivalBanner> createState() => _FestivalBannerS(); }
class _FestivalBannerS extends State<FestivalBanner> {
  Map? d;
  @override void initState() { super.initState(); Api.I.get('/festivals/today').then((r) { if (mounted && r is Map) setState(() => d = Map.from(r)); }).catchError((_) {}); }
  @override Widget build(BuildContext c) {
    final se = d?['season'] as Map?; final next = ((d?['upcoming'] as List?) ?? []).take(3).toList();
    if (d == null || (se == null && next.isEmpty)) return const SizedBox.shrink();
    final cols = _season[se?['theme']] ?? (se != null ? const [Color(0xFF9A3412), Color(0xFFE97039)] : null);
    final fg = cols == null ? null : Colors.white;
    final greet = se == null ? null : '${se[L.lang.value == 'en' ? 'en' : L.lang.value == 'gu' ? 'gu' : 'hi'] ?? ''}';
    return Padding(padding: const EdgeInsets.only(bottom: 12), child: InkWell(borderRadius: BorderRadius.circular(18), onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const FestivalsPage())),
      child: Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), gradient: cols == null ? null : LinearGradient(colors: cols), color: cols == null ? Theme.of(c).cardColor : null,
          boxShadow: const [BoxShadow(color: Color(0x22000000), blurRadius: 10, offset: Offset(0, 4))]),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (greet != null) Row(children: [Text('${se!['emoji'] ?? '🎉'}', style: const TextStyle(fontSize: 30)), const SizedBox(width: 10), Expanded(child: Text(greet, style: TextStyle(color: fg, fontWeight: FontWeight.w800, fontSize: 15.5)))]),
          if (next.isNotEmpty) ...[if (greet != null) const SizedBox(height: 10),
            Text(L.t('Coming festivals'), style: TextStyle(color: fg?.withValues(alpha: .85), fontSize: 12, fontWeight: FontWeight.w700)), const SizedBox(height: 6),
            Wrap(spacing: 6, runSpacing: 6, children: [for (final x in next) Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: fg == null ? Brand.orange.withValues(alpha: .1) : Colors.white.withValues(alpha: .18), borderRadius: BorderRadius.circular(20)),
              child: Text('${x['emoji'] ?? ''} ${_fname(Map.from(x))} · ${_d(x['fest_date'])}${x['tentative'] == true ? '*' : ''}', style: TextStyle(color: fg, fontSize: 12.5, fontWeight: FontWeight.w600)))])],
        ]))));
  }
}

/// Festival calendar (year chips, month-wise list). Today's festival is highlighted; * = date depends on the moon.
class FestivalsPage extends StatefulWidget { const FestivalsPage({super.key}); @override State<FestivalsPage> createState() => _FestivalsPageS(); }
class _FestivalsPageS extends State<FestivalsPage> {
  int year = DateTime.now().year; List<int> years = [];
  @override void initState() { super.initState(); Api.I.get('/festivals/years').then((r) { if (mounted && r is List) setState(() => years = r.map((e) => (e as num).toInt()).toList()); }).catchError((_) {}); }
  @override Widget build(BuildContext c) {
    final today = DateFormat('yyyy-MM-dd').format(DateTime.now());
    return Scaffold(appBar: AppBar(title: Text(L.t('Festival calendar'))), body: Column(children: [
      if (years.isNotEmpty) SizedBox(height: 52, child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(12, 8, 12, 4), children: [
        for (final y in years) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(label: Text('$y'), selected: y == year, onSelected: (_) => setState(() => year = y)))])),
      Expanded(child: Loader<List>(key: ValueKey(year), load: () async => List.from(await Api.I.get('/festivals?year=$year')), builder: (c, rows, _) {
        if (rows.isEmpty) return Center(child: Text(L.t('Nothing pending')));
        final byMonth = <String, List<Map>>{}; for (final r in rows) { final m = Map.from(r); byMonth.putIfAbsent('${m['fest_date']}'.substring(0, 7), () => []).add(m); }
        return ListView(padding: const EdgeInsets.fromLTRB(12, 4, 12, 30), children: [
          for (final e in byMonth.entries) Card(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(padding: const EdgeInsets.fromLTRB(14, 12, 14, 6), child: Text(DateFormat('MMMM yyyy').format(DateTime.parse('${e.key}-01')), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
            for (final x in e.value) Container(color: x['fest_date'] == today ? Brand.orange.withValues(alpha: .12) : null, child: ListTile(dense: true,
              leading: SizedBox(width: 44, child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Text('${x['fest_date']}'.substring(8), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)), Text(DateFormat('EEE').format(DateTime.parse('${x['fest_date']}')), style: const TextStyle(fontSize: 11))])),
              title: Text('${x['emoji'] ?? '🎉'}  ${_fname(x)}${x['tentative'] == true ? ' *' : ''}', style: TextStyle(fontWeight: FontWeight.w700, color: '${x['fest_date']}'.compareTo(today) < 0 ? Colors.grey : null)),
              subtitle: x['tentative'] == true ? Text('* ${L.t('date depends on the moon')}', style: const TextStyle(fontSize: 11)) : null)),
          ])),
        ]);
      })),
    ]));
  }
}
