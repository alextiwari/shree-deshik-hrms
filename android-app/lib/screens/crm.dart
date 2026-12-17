import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import '../core/session.dart';
import 'common.dart';
import 'project_center.dart';
import 'bookings.dart';

/// Sales CRM in the app (shown only to people with a sales / telecaller role):
/// dashboard like the office CRM, leads, follow-ups, "Add New Site Visit", site visits, inventory (Plot / Row House / Apartment / Farm-Land / Commercial), telecalling, bookings.
const Map<String, String> _st = {
  'new': 'New', 'very_interested': 'Very interested', 'warm': 'Warm', 'cold': 'Cold', 'in_followup': 'In follow-up', 'ready_to_visit': 'Ready to visit', 'visit_done': 'Visit done', 'negotiation': 'Negotiation', 'booked': 'Booked', 'lost': 'Lost',
  'scheduled': 'Scheduled', 'done_good': 'Visit done – good client', 'not_interested': 'Not interested', 'cancelled': 'Cancelled', 'available': 'Available', 'hold': 'Hold', 'sold': 'Sold', 'blocked': 'Blocked'};
String stl(String? s) => L.t(_st[s] ?? (s ?? ''));
Color stColor(String? s) => switch (s) {
      'booked' || 'visit_done' || 'done_good' || 'ready_to_visit' || 'available' => Brand.ok,
      'lost' || 'not_interested' || 'blocked' => Brand.err,
      'warm' || 'in_followup' || 'hold' => Brand.warn,
      'very_interested' || 'negotiation' => Brand.orange,
      'new' => Brand.blue,
      _ => Colors.blueGrey };
Widget stChip(String? s) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: stColor(s).withValues(alpha: .14), borderRadius: BorderRadius.circular(8)),
    child: Text(stl(s).toUpperCase(), style: TextStyle(color: stColor(s), fontSize: 10, fontWeight: FontWeight.w800)));
Widget scoreChip(dynamic v) { final n = (v is num) ? v.toInt() : int.tryParse('$v') ?? 0; final c = n >= 75 ? Brand.ok : n >= 50 ? Brand.orange : Colors.blueGrey;
  return Container(padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2), decoration: BoxDecoration(color: c.withValues(alpha: .14), borderRadius: BorderRadius.circular(7)), child: Text('$n', style: TextStyle(color: c, fontWeight: FontWeight.w800, fontSize: 12))); }
String crs(dynamic v) { final x = num.tryParse('${v ?? 0}') ?? 0; if (x >= 10000000) return '₹${(x / 10000000).toStringAsFixed(2)} Cr'; if (x >= 100000) return '₹${(x / 100000).toStringAsFixed(1)} L'; return inr(x); }
String dts(dynamic d) => d == null ? '—' : DateFormat('d MMM, hh:mm a').format(DateTime.parse('$d').toLocal());
Future<void> callNo(String p) async { try { await launchUrl(Uri.parse('tel:+91$p')); } catch (_) {} }
/// WhatsApp-style mark (round chat bubble with a phone inside) – Flutter has no built-in WhatsApp icon.
/// WhatsApp's own logo (assets/whatsapp.png, tinted), so people recognise it at once.
Widget waIcon({double size = 22, Color color = Colors.white}) => Image.asset('assets/whatsapp.png', width: size, height: size, color: color, colorBlendMode: BlendMode.srcIn, filterQuality: FilterQuality.medium);
Future<void> waNo(String p, [String text = '']) async { try { await launchUrl(Uri.parse('https://wa.me/${p.isEmpty ? '' : '91$p'}${text.isEmpty ? '' : '?text=${Uri.encodeComponent(text)}'}'), mode: LaunchMode.externalApplication); } catch (_) {} }
Future<T?> open<T>(BuildContext c, Widget w) => Navigator.push<T>(c, MaterialPageRoute(builder: (_) => w));
const _budgets = {1000000: '10 Lacs', 2000000: '20 Lacs', 3000000: '30 Lacs', 4000000: '40 Lacs', 5000000: '50 Lacs', 7500000: '75 Lacs', 10000000: '1 Cr+'};
const _interest = ['PLOT', 'VILLA', 'ROW HOUSE', '2BHK', '3BHK', '4BHK', 'SHOP', 'INDUSTRIAL'];
const _ptypes = {'plot': ['Plot', Icons.location_on_outlined, Color(0xFFC9D6FB)], 'row_house': ['Row House', Icons.holiday_village_outlined, Color(0xFFCFE3EA)], 'apartment': ['Apartment', Icons.apartment, Color(0xFFE3CDF3)], 'farm_land': ['Farm-Land', Icons.landscape_outlined, Color(0xFFECECEC)], 'mixed': ['Residential + Commercial', Icons.location_city, Color(0xFFD8E8D0)], 'commercial': ['Commercial', Icons.storefront_outlined, Color(0xFFF6DEAC)], 'industrial': ['Industrial', Icons.factory_outlined, Color(0xFFE5DCCF)]};

class CrmMeta { static Map? _m; static Future<Map> get({bool fresh = false}) async { if (fresh || _m == null) _m = Map.from(await Api.I.get('/crm/meta')); return _m!; } }

Future<DateTime?> pickDateTime(BuildContext c, {DateTime? initial}) async {
  final now = DateTime.now(); final d = await showDatePicker(context: c, firstDate: now.subtract(const Duration(days: 60)), lastDate: now.add(const Duration(days: 365)), initialDate: initial ?? now.add(const Duration(days: 1)));
  if (d == null || !c.mounted) return null;
  final t = await showTimePicker(context: c, initialTime: TimeOfDay.fromDateTime(initial ?? DateTime(now.year, now.month, now.day, 11)));
  return DateTime(d.year, d.month, d.day, t?.hour ?? 11, t?.minute ?? 0);
}

/* ======================================================================== CRM home */
class CrmScreen extends StatefulWidget { final List perms; const CrmScreen({super.key, required this.perms}); @override State<CrmScreen> createState() => _CrmHome(); }
class _CrmHome extends State<CrmScreen> {
  int k = 0;
  bool has(String p) => widget.perms.contains('*') || widget.perms.contains(p);
  void refresh() => setState(() => k++);
  Widget row(BuildContext c, IconData ic, Color col, String label, dynamic n, Widget page) => Card(margin: const EdgeInsets.only(bottom: 8), child: ListTile(
    onTap: () async { await open(c, page); refresh(); }, leading: IconBox(ic, col, size: 38), title: Text(L.t(label), style: const TextStyle(fontWeight: FontWeight.w700)),
    trailing: SizedBox(width: 118, child: Row(mainAxisAlignment: MainAxisAlignment.end, children: [
      Container(constraints: const BoxConstraints(minWidth: 34), padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3), decoration: BoxDecoration(border: Border.all(color: Colors.grey.shade400), borderRadius: BorderRadius.circular(8)), child: Text('$n', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800))),
      const SizedBox(width: 6), Container(padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4), decoration: BoxDecoration(color: col.withValues(alpha: .12), borderRadius: BorderRadius.circular(8)), child: Text(L.t('See more'), style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: col)))]))));
  Widget _todayCard(BuildContext c, Map d) {
    final l = Map.from(d['leads'] ?? {}), v = Map.from(d['visits'] ?? {}); final h = DateTime.now().hour; final name = (Session.I.name ?? '').split(' ').first;
    final rows = [[Icons.check_box_outlined, const Color(0xFFE8A73D), 'Follow-ups', l['followups_today'] ?? 0, const LeadsPage(tab: 'today')], [Icons.location_on_outlined, const Color(0xFF2F80ED), 'Site Visits', v['today'] ?? 0, const VisitsPage(tab: 'today')], [Icons.warning_amber_rounded, const Color(0xFFE0453A), 'Overdue', (l['followups_pending'] ?? 0) + (v['pending'] ?? 0), const LeadsPage(tab: 'pending')]];
    return Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.fromLTRB(14, 12, 14, 6), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [Expanded(child: Text('${L.t(h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening')}${name.isEmpty ? '' : ', $name'} 👋', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))), Text(DateFormat('d MMM, EEE').format(DateTime.now()), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600))]),
      const SizedBox(height: 6), Text("${L.t("Today's Tasks")} (${rows.fold<num>(0, (a, r) => a + (r[3] as num))})", style: const TextStyle(fontWeight: FontWeight.w700)),
      for (final r in rows) InkWell(onTap: () async { await open(c, r[4] as Widget); refresh(); }, child: Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(children: [Icon(r[0] as IconData, color: r[1] as Color, size: 20), const SizedBox(width: 10), Expanded(child: Text(L.t(r[2] as String), style: const TextStyle(fontWeight: FontWeight.w600))),
        Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2), decoration: BoxDecoration(color: r[1] as Color, borderRadius: BorderRadius.circular(20)), child: Text('${r[3]}'.padLeft(2, '0'), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))), const Icon(Icons.chevron_right)])))])));
  }
  Widget _funnel(BuildContext c, Map d) {
    final m = <String, int>{for (final f in (d['funnel'] as List? ?? [])) '${f['status']}': (f['n'] as num).toInt()}; int n(List<String> k) => k.fold(0, (a, x) => a + (m[x] ?? 0));
    final total = m.values.fold(0, (a, b) => a + b); final rows = [['Enquiries', total, const Color(0xFF2F80ED)], ['Qualified Leads', total - n(['new', 'lost', 'cold']), const Color(0xFF16A5A5)], ['Site Visits', n(['visit_done', 'negotiation', 'booked']), const Color(0xFFE8B830)], ['Negotiation', n(['negotiation', 'booked']), const Color(0xFFF08A24)], ['Bookings', n(['booked']), const Color(0xFFE0453A)]];
    return Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(children: [const Icon(Icons.filter_alt_outlined, size: 19, color: Color(0xFFE06A37)), const SizedBox(width: 6), Text(L.t('Lead Funnel'), style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800))]), const SizedBox(height: 8),
      for (var i = 0; i < rows.length; i++) Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Row(children: [SizedBox(child: Container(width: 170.0 - i * 24, height: 26, alignment: Alignment.center, margin: EdgeInsets.only(left: i * 12.0), decoration: BoxDecoration(color: rows[i][2] as Color, borderRadius: BorderRadius.circular(6)), child: Text('${rows[i][1]}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)))), const SizedBox(width: 10), Expanded(child: Text(L.t(rows[i][0] as String), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)))]))])));
  }
  static String? _art(String name, bool logo) { final n = name.toLowerCase(); if (n.contains('ayodhya')) return logo ? 'assets/projects/ayodhya_logo.png' : 'assets/projects/ayodhya_gate.jpg'; if (n.contains('divine')) return logo ? 'assets/projects/divine_logo.png' : 'assets/projects/divine_render.jpg'; if (n.contains('industrial') || n.contains('ananta')) return logo ? 'assets/projects/industrial_logo.png' : 'assets/projects/industrial_gate.jpg'; return null; }
  Widget _projCard(BuildContext c, Map p) {
    final total = (p['total'] as num?)?.toInt() ?? 0, booked = ((p['booked'] as num?) ?? 0).toInt() + ((p['sold'] as num?) ?? 0).toInt(), avail = (p['available'] as num?)?.toInt() ?? 0; final pc = total == 0 ? 0.0 : booked / total;
    final cover = p['cover_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['cover_file_id']}')) as ImageProvider : (_art('${p['name']}', false) != null ? AssetImage(_art('${p['name']}', false)!) : null);
    final logo = p['logo_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['logo_file_id']}')) as ImageProvider : (_art('${p['name']}', true) != null ? AssetImage(_art('${p['name']}', true)!) : null);
    return SizedBox(width: 250, child: Card(margin: const EdgeInsets.only(right: 10), clipBehavior: Clip.antiAlias, child: InkWell(onTap: () async { await open(c, InventoryPage(bookFor: null)); refresh(); }, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(height: 96, child: Stack(fit: StackFit.expand, children: [if (cover != null) Image(image: cover, fit: BoxFit.cover, errorBuilder: (_, __, ___) => Container(color: const Color(0xFF1D2D55))) else Container(decoration: const BoxDecoration(gradient: LinearGradient(colors: [Color(0xFF1D2D55), Color(0xFFC9632E)]))),
        if (logo != null) Positioned(left: 8, bottom: 8, child: Container(height: 30, padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3), decoration: BoxDecoration(color: Colors.white.withValues(alpha: .92), borderRadius: BorderRadius.circular(8)), child: Image(image: logo, height: 24, errorBuilder: (_, __, ___) => const SizedBox())))])),
      Padding(padding: const EdgeInsets.fromLTRB(10, 8, 10, 8), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${p['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
        const SizedBox(height: 4), Row(children: [Text('${L.t('Total')} $total', style: const TextStyle(fontSize: 11.5)), const Spacer(), Text('${L.t('Booked')} $booked', style: const TextStyle(fontSize: 11.5)), const Spacer(), Text('${L.t('Available')} $avail', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF22B06B)))]),
        const SizedBox(height: 6), Row(children: [Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: pc, minHeight: 6, backgroundColor: const Color(0x22000000), color: const Color(0xFFD9822B)))), const SizedBox(width: 6), Text('${(pc * 100).round()}%', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800))])]))]))));
  }
  Widget _perf(BuildContext c, Map d) {
    final b = Map.from(d['bookings'] ?? {}); final v = Map.from(d['visits'] ?? {}); final l = Map.from(d['leads'] ?? {});
    final tiles = [[Icons.groups, const Color(0xFF7B5CD6), '${l['new_7d'] ?? 0}', 'New leads (7 days)'], [Icons.track_changes, const Color(0xFF2F9D5B), '${v['done_30d'] ?? 0}', 'Site visits (30 days)'], [Icons.handshake, const Color(0xFFF08A24), '${b['bookings_30d'] ?? 0}', 'Bookings (30 days)'], [Icons.currency_rupee, const Color(0xFF2F80ED), crs(b['value_30d']), 'Booking value']];
    return Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(children: [const Icon(Icons.bar_chart, size: 19, color: Color(0xFFE06A37)), const SizedBox(width: 6), Text(L.t('Sales Performance'), style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800))]), const SizedBox(height: 8),
      GridView.count(shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), crossAxisCount: 2, mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 2.6, children: [for (final t in tiles) Container(padding: const EdgeInsets.all(8), decoration: BoxDecoration(border: Border.all(color: Theme.of(c).colorScheme.outlineVariant), borderRadius: BorderRadius.circular(12)),
        child: Row(children: [Container(width: 32, height: 32, decoration: BoxDecoration(color: t[1] as Color, borderRadius: BorderRadius.circular(10)), child: Icon(t[0] as IconData, color: Colors.white, size: 17)), const SizedBox(width: 8), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [Text(t[2] as String, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)), Text(L.t(t[3] as String), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5))]))]))])])));
  }
  Widget head(String t, String sub, IconData ic) => Padding(padding: const EdgeInsets.fromLTRB(2, 12, 2, 6), child: Row(children: [Icon(ic, size: 20), const SizedBox(width: 8), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(t), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), Text(L.t(sub), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant))]))]));
  @override Widget build(BuildContext c) => Scaffold(
    floatingActionButton: FloatingActionButton(heroTag: 'crm_add', backgroundColor: Brand.orange, tooltip: L.t('Add New Site Visit'), onPressed: () async { await open(c, const VisitFormPage()); refresh(); }, child: const Icon(Icons.add, color: Colors.white)),
    body: Column(children: [
      Container(width: double.infinity, padding: EdgeInsets.fromLTRB(18, MediaQuery.of(c).padding.top + 14, 8, 22), clipBehavior: Clip.antiAlias, decoration: const BoxDecoration(borderRadius: BorderRadius.vertical(bottom: Radius.circular(26)), color: Color(0xFF0C1730),
          image: DecorationImage(image: AssetImage('assets/projects/ayodhya_gate.jpg'), fit: BoxFit.cover, alignment: Alignment(0, .2), colorFilter: ColorFilter.mode(Color(0x990C1730), BlendMode.srcOver))),
        child: Row(children: [Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Sales CRM'), style: const TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: -.3)),
          Text(L.t('Leads, site visits, follow-ups, inventory'), style: const TextStyle(color: Colors.white70, fontSize: 12.5)), const SizedBox(height: 6), Container(width: 34, height: 3, decoration: BoxDecoration(color: Brand.orange, borderRadius: BorderRadius.circular(3)))])),
          IconButton(tooltip: L.t('Search'), color: Colors.white, icon: const Icon(Icons.search), onPressed: () async { await open(c, const LeadsPage(tab: '')); refresh(); })])),
      Expanded(child: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/dashboard')), builder: (c, d, reload) => ListView(padding: const EdgeInsets.fromLTRB(14, 4, 14, 90), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (has('crm.telecall')) Padding(padding: const EdgeInsets.only(top: 6), child: FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.orange, padding: const EdgeInsets.symmetric(vertical: 14)), onPressed: () async { await open(c, const TelecallPage()); refresh(); }, icon: const Icon(Icons.headset_mic), label: Text(L.t('Start calling')))),
        if (has('crm.receipts') || has('crm.leads.all')) Padding(padding: const EdgeInsets.only(top: 8), child: OutlinedButton.icon(style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 13), foregroundColor: const Color(0xFFC2541F), side: const BorderSide(color: Color(0xFFE06A37))), onPressed: () async { await open(c, const DuesPage()); refresh(); }, icon: const Icon(Icons.currency_rupee), label: Text(L.t('Payment dues & follow-up')))),
        const SizedBox(height: 10),
        Row(children: [for (final x in [[Icons.auto_awesome, const Color(0xFFE06A37), d['leads']['fresh'], 'Fresh Leads', const LeadsPage(tab: '', status: 'new')], [Icons.chat_outlined, const Color(0xFF2F6FD0), d['leads']['followups_today'], 'Follow-up', const LeadsPage(tab: 'today')], [Icons.location_on_outlined, const Color(0xFF22B06B), d['visits']['today'], 'Site Visit', const VisitsPage(tab: 'today')], [Icons.verified_outlined, const Color(0xFF8E44AD), d['bookings']?['bookings'] ?? 0, 'Bookings', has('crm.bookings') || has('crm.receipts') ? const BookingsPage() : const InventoryPage()]])
          Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(borderRadius: BorderRadius.circular(16), onTap: () async { await open(c, x[4] as Widget); refresh(); }, child: Container(padding: const EdgeInsets.fromLTRB(10, 10, 8, 10), decoration: BoxDecoration(color: (x[1] as Color).withValues(alpha: .10), borderRadius: BorderRadius.circular(16), border: Border.all(color: (x[1] as Color).withValues(alpha: .25))),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Container(width: 28, height: 28, decoration: BoxDecoration(color: x[1] as Color, borderRadius: BorderRadius.circular(9)), child: Icon(x[0] as IconData, size: 16, color: Colors.white)), const SizedBox(height: 6),
              Text('${x[2] ?? 0}', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900, height: 1.1)), Text(L.t(x[3] as String), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600))])))))]),
        const SizedBox(height: 10),
        Card(margin: EdgeInsets.zero, child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
          for (final q in [[Icons.person_add_alt_1, const Color(0xFFE06A37), 'Add Lead', const NewLeadPage()], [Icons.location_on, const Color(0xFF2F6FD0), 'Site Visit', const VisitFormPage()], [Icons.event_available, const Color(0xFF8E44AD), 'Follow-up', const LeadsPage(tab: 'today')], [Icons.apartment, const Color(0xFFC9781C), 'Projects', const InventoryPage()]])
            InkWell(onTap: () async { await open(c, q[3] as Widget); refresh(); }, child: Column(children: [Container(width: 42, height: 42, decoration: BoxDecoration(color: q[1] as Color, shape: BoxShape.circle, boxShadow: [BoxShadow(color: (q[1] as Color).withValues(alpha: .35), blurRadius: 8, offset: const Offset(0, 3))]), child: Icon(q[0] as IconData, color: Colors.white, size: 21)), const SizedBox(height: 4), Text(L.t(q[2] as String), style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600))]))]))),
        const SizedBox(height: 10), _todayCard(c, d),
        const SizedBox(height: 10), _funnel(c, d),
        if ((d['units'] as List).isNotEmpty) ...[head('Projects', 'Live inventory', Icons.apartment), SizedBox(height: 206, child: ListView(scrollDirection: Axis.horizontal, children: [for (final p in d['units']) _projCard(c, Map.from(p))]))],
        const SizedBox(height: 6), _perf(c, d),
        head("Today's Agenda", 'Get, set, action!', Icons.wb_sunny_outlined),
        row(c, Icons.location_on_outlined, Brand.blue, 'Site Visit', d['visits']['today'], const VisitsPage(tab: 'today')),
        row(c, Icons.chat_outlined, Brand.ok, 'Follow-up', d['leads']['followups_today'], const LeadsPage(tab: 'today')),
        head('Pending Tasks', 'Missed visits & follow-ups – clear these first', Icons.alarm),
        row(c, Icons.location_on_outlined, Brand.blue, 'Site Visit', d['visits']['pending'], const VisitsPage(tab: 'pending')),
        row(c, Icons.chat_outlined, Brand.ok, 'Follow-up', d['leads']['followups_pending'], const LeadsPage(tab: 'pending')),
        head('Fresh Leads', 'New leads from Facebook, WhatsApp, website', Icons.groups_outlined),
        row(c, Icons.auto_awesome, Brand.orange, 'Fresh Leads', d['leads']['fresh'], const LeadsPage(tab: '', status: 'new')),
        if (has('crm.bookings') || has('crm.receipts')) ...[head('Bookings', 'All your bookings under one umbrella', Icons.verified_outlined), row(c, Icons.verified_outlined, Brand.ok, 'Bookings', d['bookings']['bookings'], const BookingsPage())],
        const SizedBox(height: 10),
        Row(children: [Expanded(child: OutlinedButton.icon(onPressed: () async { await open(c, const NewLeadPage()); refresh(); }, icon: const Icon(Icons.person_add_alt), label: Text(L.t('New lead')))), const SizedBox(width: 10),
          Expanded(child: OutlinedButton.icon(onPressed: () async { await open(c, const LeadsPage(tab: 'open')); refresh(); }, icon: const Icon(Icons.list_alt), label: Text(L.t('All leads'))))]),
      ]))]))),
    ]));
}

/* ======================================================================== leads list */
class LeadsPage extends StatefulWidget { final String tab; final String? status; const LeadsPage({super.key, this.tab = 'open', this.status}); @override State<LeadsPage> createState() => _LeadsS(); }
class _LeadsS extends State<LeadsPage> {
  late String tab = widget.tab; String? status; String q = ''; int k = 0; final qc = TextEditingController(); Future? _kpi;
  @override void initState() { super.initState(); status = widget.status; }
  @override Widget build(BuildContext c) {
    final tabs = {'': 'All Lead', 'today_visit': 'Today Visit', 'pending_visit': 'Pending Visit', 'today': 'Today Followups', 'pending': 'Pending Followups'};
    final chips = ['', 'new', 'very_interested', 'warm', 'in_followup', 'ready_to_visit', 'visit_done', 'negotiation', 'cold'];
    final path = '/crm/leads?tab=$tab${status != null && status!.isNotEmpty ? '&status=$status' : ''}${q.isNotEmpty ? '&q=${Uri.encodeComponent(q)}' : ''}';
    return Scaffold(appBar: AppBar(title: TextField(controller: qc, decoration: InputDecoration(hintText: L.t('Search here'), border: InputBorder.none, prefixIcon: const Icon(Icons.search)), onSubmitted: (v) => setState(() => q = v.trim()))),
      floatingActionButton: FloatingActionButton(heroTag: 'lead_add', backgroundColor: Brand.orange, onPressed: () async { await open(c, const NewLeadPage()); setState(() => k++); }, child: const Icon(Icons.person_add_alt, color: Colors.white)),
      body: Column(children: [
        FutureBuilder(future: _kpi ??= Api.I.get('/crm/dashboard'), builder: (c, sn) { final d = sn.data is Map ? sn.data as Map : null;
          Widget t(IconData ic, String lbl, dynamic v, Color col, VoidCallback on) => Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(borderRadius: BorderRadius.circular(14), onTap: on, child: Container(padding: const EdgeInsets.fromLTRB(8, 8, 6, 8),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), gradient: LinearGradient(colors: [col.withValues(alpha: .35), col.withValues(alpha: .12)]), border: Border.all(color: col.withValues(alpha: .6))),
            child: Row(children: [Icon(ic, color: col, size: 22), const SizedBox(width: 6), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(lbl), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600)), Text('${v ?? '–'}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900, height: 1.1))]))])))));
          return Padding(padding: const EdgeInsets.fromLTRB(7, 8, 7, 2), child: Row(children: [
            t(Icons.groups_outlined, 'Total Leads', d?['leads']?['total'], const Color(0xFF3B82F6), () => setState(() { tab = ''; status = ''; })),
            t(Icons.event_available, 'Today Visit', d?['visits']?['today'], const Color(0xFF22B06B), () => setState(() => tab = 'today_visit')),
            t(Icons.hourglass_bottom, 'Pending', d?['leads']?['followups_pending'], const Color(0xFFF5B301), () => setState(() => tab = 'pending')),
            t(Icons.handshake_outlined, 'Booked', d?['leads']?['booked'], const Color(0xFF8E44AD), () => setState(() { tab = ''; status = 'booked'; }))])); }),
        SingleChildScrollView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(10, 6, 10, 0), child: Row(children: [for (final e in tabs.entries) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(label: Text(L.t(e.value)), selected: tab == e.key, onSelected: (_) => setState(() => tab = e.key)))])),
        SingleChildScrollView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(10, 4, 10, 4), child: Row(children: [for (final s in chips) Padding(padding: const EdgeInsets.only(right: 6), child: FilterChip(label: Text(s.isEmpty ? L.t('All') : stl(s), style: const TextStyle(fontSize: 12)), selected: (status ?? '') == s, onSelected: (_) => setState(() => status = s)))])),
        Expanded(child: Loader<List>(key: ValueKey('$path$k'), load: () async => List.from(await Api.I.get(path)), builder: (c, list, reload) => list.isEmpty
          ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('No More Data Available !')))])
          : ListView.builder(padding: const EdgeInsets.fromLTRB(10, 4, 10, 90), itemCount: list.length, itemBuilder: (c, i) => LeadCard(lead: list[i], onChanged: () => setState(() => k++))))),
      ]));
  }
}

class LeadCard extends StatelessWidget {
  final Map lead; final VoidCallback onChanged; const LeadCard({super.key, required this.lead, required this.onChanged});
  @override Widget build(BuildContext c) {
    final l = lead; final muted = Theme.of(c).colorScheme.onSurfaceVariant; final due = l['next_followup_at'] != null && DateTime.parse('${l['next_followup_at']}').isBefore(DateTime.now()) && !['booked', 'lost'].contains(l['status']);
    Widget kv(String k, dynamic v, {Color? col}) => Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(k), style: TextStyle(fontSize: 11, color: muted)), Text('${v ?? '—'}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: col))]));
    return Card(margin: const EdgeInsets.only(bottom: 10), child: InkWell(borderRadius: BorderRadius.circular(16), onTap: () async { await open(c, LeadPage(id: l['id'])); onChanged(); }, child: Container(
      decoration: BoxDecoration(border: Border(left: BorderSide(color: stColor('${l['status']}'), width: 4))), padding: const EdgeInsets.fromLTRB(12, 10, 10, 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: Text('${l['name']}'.toUpperCase(), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800))), stChip('${l['status']}')]),
        const SizedBox(height: 2), Row(children: [Text('${L.t('Phone')}: ${l['phone']}', style: const TextStyle(fontWeight: FontWeight.w700)), const SizedBox(width: 8), scoreChip(l['score'])]),
        const SizedBox(height: 6), Row(children: [kv('Project', l['project']), kv('Lead', '#${l['id']}')]),
        const SizedBox(height: 4), Row(children: [kv('Scheduled', dts(l['next_followup_at']), col: due ? Brand.err : null), kv('Source', l['source'])]),
        const SizedBox(height: 4), Row(children: [kv('Assign to', l['owner_name']), kv('Budget', l['budget'] != null ? crs(l['budget']) : null)]),
        const SizedBox(height: 8),
        Row(children: [
          FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFF3DBB6E), padding: const EdgeInsets.symmetric(horizontal: 10), minimumSize: const Size(0, 34)), onPressed: () async { await open(c, LeadPage(id: l['id'])); onChanged(); }, child: Text('${L.t('Show History')} ${l['history'] ?? ''}', style: const TextStyle(fontSize: 12))),
          const SizedBox(width: 8),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFF2994A), padding: const EdgeInsets.symmetric(horizontal: 12), minimumSize: const Size(0, 34)), onPressed: () async { if (await followUpSheet(c, l) == true) onChanged(); }, child: Text(L.t('Add New'), style: const TextStyle(fontSize: 12))),
          const Spacer(),
          SizedBox(width: 44, height: 44, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () => waShareSheet(c, l), icon: waIcon())), const SizedBox(width: 6), SizedBox(width: 44, height: 44, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF1D5FE8)), onPressed: () async { if (await callAndFollowUp(c, l) == true) onChanged(); }, icon: const Icon(Icons.call, color: Colors.white))),
        ]),
      ]))));
  }
}

/// "Add New" follow-up: what the customer said + next date & time.
Future<bool?> followUpSheet(BuildContext context, Map l) async {
  final meta = await CrmMeta.get(); if (!context.mounted) return null;
  String st = '${l['status']}' == 'new' ? 'in_followup' : '${l['status']}'; DateTime next = DateTime.now().add(const Duration(days: 2)); final rem = TextEditingController(); String? err;
  return showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 6, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text(L.t('Add New Followup'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), Text('${l['name']} · ${l['phone']}', textAlign: TextAlign.center),
    const SizedBox(height: 12),
    DropdownButtonFormField<String>(value: (meta['statuses'] as List).contains(st) ? st : null, decoration: InputDecoration(labelText: '${L.t('Followup Status')} *'), items: [for (final x in (meta['statuses'] as List).where((x) => x != 'booked')) DropdownMenuItem(value: '$x', child: Text(stl('$x')))], onChanged: (v) => set(() => st = v ?? st)),
    const SizedBox(height: 10),
    if (st != 'lost') ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text('${L.t('Next Followup Date')} *'), subtitle: Text(DateFormat('d MMM yyyy, hh:mm a').format(next)), onTap: () async { final d = await pickDateTime(s, initial: next); if (d != null) set(() => next = d); }),
    TextField(controller: rem, maxLines: 2, decoration: InputDecoration(labelText: '${L.t('Remark')} *', hintText: L.t('What did the customer say?'), errorText: err, suffixIcon: MicButton(controller: rem))),
    const SizedBox(height: 14),
    FilledButton(onPressed: () async {
      if (rem.text.trim().isEmpty) { set(() => err = L.t('Write what the customer said')); return; }
      try { await Api.I.post('/crm/leads/${l['id']}/followup', {'status': st, 'remark': rem.text.trim(), if (st != 'lost') 'next_followup_at': next.toUtc().toIso8601String()}); if (s.mounted) { Navigator.pop(s, true); toast(context, L.t('Follow-up saved – reminder set')); } }
      catch (e) { set(() => err = e.toString()); } }, child: Text(L.t('Save'))),
  ]))));
}

/* ======================================================================== one lead */
class LeadPage extends StatefulWidget { final int id; const LeadPage({super.key, required this.id}); @override State<LeadPage> createState() => _LeadS(); }
class _LeadS extends State<LeadPage> {
  int k = 0;
  Future<void> outcome(BuildContext c, Map l) async {
    final o = await showModalBottomSheet<String>(context: c, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [Padding(padding: const EdgeInsets.all(12), child: Text(L.t('How did the call go?'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
      for (final e in {'interested': '✅ Interested – fix site visit', 'callback': '⏰ Call back tomorrow', 'connected': '💬 Talked – keep following', 'not_reachable': '📵 Not reachable', 'not_interested': '✖ Not interested', 'wrong_number': '☒ Wrong number'}.entries) ListTile(title: Text(L.t(e.value)), onTap: () => Navigator.pop(s, e.key))])));
    if (o == null || !c.mounted) return; DateTime? at;
    if (o == 'interested') { at = await pickDateTime(c, initial: DateTime.now().add(const Duration(days: 2))); if (!c.mounted) return; }
    try { await Api.I.post('/crm/leads/${l['id']}/call', {'outcome': o, 'duration_sec': 60, if (at != null) 'visit_at': at.toUtc().toIso8601String()}); if (c.mounted) toast(c, L.t('Call saved')); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text('${L.t('Lead')} #${widget.id}')), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/leads/${widget.id}')), builder: (c, l, reload) {
    final muted = Theme.of(c).colorScheme.onSurfaceVariant;
    final d = Map.from(l['details'] ?? {}); final hist = List.from(l['history'] ?? []);
    final score = leadScore(l);
    Widget info(IconData ic, String t, String? v, {Color? col}) => Expanded(child: Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(children: [Icon(ic, size: 22, color: muted), const SizedBox(width: 8),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(t), style: TextStyle(fontSize: 11, color: muted)), Text(v == null || v.isEmpty || v == 'null' ? '—' : v, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: col))]))])));
    Widget act2(Widget icon, String t, VoidCallback f, {Color? bg, Color? fg}) => Padding(padding: const EdgeInsets.only(right: 7), child: Material(color: bg ?? Theme.of(c).colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(14), child: InkWell(borderRadius: BorderRadius.circular(14), onTap: f, child: SizedBox(width: 74, height: 64, child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [IconTheme(data: IconThemeData(color: fg ?? Theme.of(c).colorScheme.onSurface, size: 24), child: icon), const SizedBox(height: 3), Text(L.t(t), maxLines: 1, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: fg))])))));
    return ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 30), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(decoration: BoxDecoration(color: Theme.of(c).cardColor, borderRadius: BorderRadius.circular(18), border: Border(left: const BorderSide(color: Color(0xFFF5B301), width: 4), top: BorderSide(color: muted.withValues(alpha: .2)), right: BorderSide(color: muted.withValues(alpha: .2)), bottom: BorderSide(color: muted.withValues(alpha: .2)))),
        padding: const EdgeInsets.fromLTRB(14, 12, 12, 12), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(width: 58, height: 58, decoration: BoxDecoration(gradient: const LinearGradient(colors: [Color(0xFFF7C948), Color(0xFFD99A0B)]), borderRadius: BorderRadius.circular(14)), child: const Icon(Icons.person, color: Colors.white, size: 38)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [Expanded(child: Text('${l['name']}'.toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900))), stChip('${l['status']}')]),
            const SizedBox(height: 2),
            Row(children: [Text('${L.t('Lead')} #${l['id']}', style: TextStyle(color: muted, fontSize: 12.5)), const SizedBox(width: 6), Container(padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1), decoration: BoxDecoration(border: Border.all(color: muted.withValues(alpha: .5)), borderRadius: BorderRadius.circular(8)), child: Text('${l['source'] ?? ''}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)))]),
            const SizedBox(height: 4),
            Row(children: [InkWell(onTap: () async { if (await callAndFollowUp(c, l) == true) setState(() => k++); }, child: Row(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.call, color: Color(0xFF22B06B), size: 18), const SizedBox(width: 4), Text('${l['phone']}', style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800))])),
              const SizedBox(width: 6), InkWell(onTap: () => waShareSheet(c, l), child: waIcon(color: const Color(0xFF25D366), size: 22)), const SizedBox(width: 8),
              Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: const Color(0xFF22B06B).withValues(alpha: .15), borderRadius: BorderRadius.circular(8)), child: Text('${L.t('Score')} $score', style: const TextStyle(color: Color(0xFF22B06B), fontWeight: FontWeight.w800, fontSize: 12)))]),
          ]))]),
        const SizedBox(height: 8), Divider(height: 1, color: muted.withValues(alpha: .2)),
        Row(children: [info(Icons.apartment, 'Primary Interest', '${l['interest'] ?? d['property_type'] ?? ''}'), info(Icons.home_outlined, 'Preferred Projects', '${l['project'] ?? ''}')]),
        Row(children: [info(Icons.event_note, 'Next Followup Date', l['next_followup_at'] == null ? null : dts(l['next_followup_at']), col: const Color(0xFFF5B301)), info(Icons.sell_outlined, 'Budget', l['budget'] != null ? crs(l['budget']) : null)]),
        Row(children: [info(Icons.person_outline, 'Assign to', '${l['owner_name'] ?? ''}'), info(Icons.location_on_outlined, 'Location', [l['city'], d['location_pref']].where((x) => x != null && '$x'.isNotEmpty).join(' – '))]),
        const SizedBox(height: 8),
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
          act2(const Icon(Icons.call), 'Call', () async { if (await callAndFollowUp(c, l) == true) setState(() => k++); }, bg: const Color(0xFF15803D), fg: Colors.white),
          act2(waIcon(size: 24), 'WhatsApp', () => waShareSheet(c, l), bg: const Color(0xFF16A34A), fg: Colors.white),
          act2(const Icon(Icons.edit_calendar_outlined), 'Follow-up', () async { if (await followUpSheet(c, l) == true) setState(() => k++); }),
          act2(const Icon(Icons.location_on_outlined), 'Site visit', () async { await open(c, VisitFormPage(lead: l)); setState(() => k++); }),
          act2(const Icon(Icons.history), '${L.t('History')} (${hist.length})', () => showModalBottomSheet(context: c, isScrollControlled: true, builder: (s) => DraggableScrollableSheet(expand: false, initialChildSize: .7, builder: (s, sc) => ListView(controller: sc, padding: const EdgeInsets.all(16), children: [Text(L.t('History'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)), const SizedBox(height: 8),
            for (final h in hist) Container(margin: const EdgeInsets.only(bottom: 10), padding: const EdgeInsets.only(left: 10), decoration: const BoxDecoration(border: Border(left: BorderSide(color: Brand.orange, width: 2))), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${dts(h['at'])} · ${h['by'] ?? ''}', style: TextStyle(fontSize: 11.5, color: muted)), Text('${h['text'] ?? h['kind'] ?? ''}')]))])))),
          act2(const Icon(Icons.note_add_outlined), 'Notes', () async { final t = TextEditingController(); final ok = await showDialog<bool>(context: c, builder: (s) => AlertDialog(title: Text(L.t('Add note')), content: TextField(controller: t, maxLines: 3, autofocus: true, decoration: InputDecoration(suffixIcon: MicButton(controller: t))), actions: [TextButton(onPressed: () => Navigator.pop(s, false), child: Text(L.t('Cancel'))), FilledButton(onPressed: () => Navigator.pop(s, true), child: Text(L.t('Save')))]));
            if (ok == true && t.text.trim().isNotEmpty) { try { await Api.I.post('/crm/leads/${l['id']}/note', {'text': t.text.trim()}); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } } }),
          if ('${l['status']}' != 'booked') act2(const Icon(Icons.verified_outlined), 'Book', () async { await open(c, InventoryPage(bookFor: l)); setState(() => k++); }),
        ])),
      ])),
      const SizedBox(height: 12),
      ShareProjectsPanel(lead: l),
      const SizedBox(height: 10),
      Card(child: Column(children: [for (final e in {'Project': l['project'], 'Interested In': l['interest'], 'Budget': l['budget'] != null ? crs(l['budget']) : null, 'Assign to': l['owner_name'], 'Next follow-up': dts(l['next_followup_at']), 'City': l['city'], 'Email': l['email'], 'Created': dts(l['created_at'])}.entries)
        ListTile(dense: true, title: Text(L.t(e.key)), trailing: SizedBox(width: 190, child: Text('${e.value ?? '—'}', textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700))))])),
      if ((l['visits'] as List).isNotEmpty) ...[Section(L.t('Site visits')), Card(child: Column(children: [for (final v in l['visits']) ListTile(dense: true, title: Text('${dts(v['visit_at'])} · ${v['project'] ?? ''}'), subtitle: Text('${v['by_name'] ?? ''}  ${v['remark'] ?? ''}'), trailing: SizedBox(width: 110, child: Align(alignment: Alignment.centerRight, child: stChip('${v['status']}'))))]))],
      Section(L.t('History')),
      Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [for (final h in l['history']) Container(margin: const EdgeInsets.only(bottom: 10), padding: const EdgeInsets.only(left: 10), decoration: const BoxDecoration(border: Border(left: BorderSide(color: Brand.orange, width: 2))), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${dts(h['at'])} · ${h['by_name'] ?? 'System'}', style: TextStyle(fontSize: 11.5, color: muted)), Text('${h['text'] ?? ''}')]))]))),
    ]))]);
  }));
}

/* ======================================================================== add lead / site visit form */
class NewLeadPage extends StatefulWidget { const NewLeadPage({super.key}); @override State<NewLeadPage> createState() => _NewLeadS(); }
class _NewLeadS extends State<NewLeadPage> {
  final name = TextEditingController(), phone = TextEditingController(), note = TextEditingController(); String? source = 'Walk-in'; int? project; int? budget; String? interest; Set<String> errs = {}; String? dup; bool busy = false;
  final wa = TextEditingController(), alt = TextEditingController(), email = TextEditingController(), city = TextEditingController(), company = TextEditingController(), bmax = TextEditingController(), campaign = TextEditingController();
  String? config, purpose, loan, level = 'Warm', possession; bool consent = true; DateTime? next;
  Widget _chips(String label, List<String> opts, String? v, void Function(String?) on) => Padding(padding: const EdgeInsets.only(top: 8), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(label), style: const TextStyle(fontWeight: FontWeight.w600)), Wrap(spacing: 6, children: [for (final x in opts) ChoiceChip(label: Text(L.t(x)), selected: v == x, onSelected: (_) => on(v == x ? null : x))])]));
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('New lead'))), body: FutureBuilder<Map>(future: CrmMeta.get(), builder: (c, s) { if (!s.hasData) return const Center(child: CircularProgressIndicator()); final m = s.data!;
    return ListView(padding: const EdgeInsets.all(16), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: name, decoration: InputDecoration(labelText: '${L.t('Full Name')} *', errorText: errs.contains('name') ? L.t('Required') : null)), const SizedBox(height: 10),
      TextField(controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${L.t('Mobile Number')} *', prefixText: '+91 ', errorText: dup ?? (errs.contains('phone') ? L.t('10 digit mobile number') : null)), onChanged: (v) async { final p = v.replaceAll(RegExp(r'\D'), ''); if (p.length >= 10) { try { final r = await Api.I.get('/crm/check-phone?phone=$p'); setState(() => dup = r['exists'] == true ? '${L.t('Already a lead')}: #${r['lead']['id']} ${r['lead']['name']}' : null); } catch (_) {} } else if (dup != null) { setState(() => dup = null); } }),
      const SizedBox(height: 10),
      DropdownButtonFormField<int>(value: project, decoration: InputDecoration(labelText: L.t('Project')), items: [for (final p in m['projects']) DropdownMenuItem(value: p['id'] as int, child: Text('${p['name']}'))], onChanged: (v) => setState(() => project = v)), const SizedBox(height: 10),
      DropdownButtonFormField<String>(value: source, decoration: InputDecoration(labelText: '${L.t('Source')} *'), items: [for (final x in m['sources']) DropdownMenuItem(value: '$x', child: Text('$x'))], onChanged: (v) => setState(() => source = v)),
      const SizedBox(height: 12), Text(L.t('Budget Upto'), style: const TextStyle(fontWeight: FontWeight.w600)), Wrap(spacing: 6, children: [for (final e in _budgets.entries) ChoiceChip(label: Text(e.value), selected: budget == e.key, onSelected: (_) => setState(() => budget = budget == e.key ? null : e.key))]),
      const SizedBox(height: 8), Text(L.t('Interested In'), style: const TextStyle(fontWeight: FontWeight.w600)), Wrap(spacing: 6, children: [for (final x in _interest) ChoiceChip(label: Text(x), selected: interest == x, onSelected: (_) => setState(() => interest = interest == x ? null : x))]),
      const SizedBox(height: 10), TextField(controller: note, maxLines: 2, decoration: InputDecoration(labelText: L.t('Remark'), suffixIcon: MicButton(controller: note))),
      const SizedBox(height: 8),
      Card(margin: EdgeInsets.zero, child: ExpansionTile(title: Text(L.t('More details'), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(L.t('Customer details'), style: const TextStyle(fontSize: 12)), childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12), children: [
        TextField(controller: wa, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: L.t('WhatsApp number'), errorText: errs.contains('wa') ? L.t('10 digit mobile number') : null)),
        TextField(controller: alt, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: L.t('Alternate mobile'), errorText: errs.contains('alt') ? L.t('10 digit mobile number') : null)),
        TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: L.t('Email'), errorText: errs.contains('email') ? L.t('Required') : null)),
        TextField(controller: city, decoration: InputDecoration(labelText: L.t('City'))),
        TextField(controller: company, decoration: InputDecoration(labelText: L.t('Company / business'))),
        _chips('Configuration', ['1 BHK', '2 BHK', '3 BHK', '4 BHK / villa', 'Plot', 'Shop', 'Shed'], config, (x) => setState(() => config = x)),
        TextField(controller: bmax, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Budget up to (lakh)'))),
        _chips('Purpose', ['Own use', 'Investment', 'Both'], purpose, (x) => setState(() => purpose = x)),
        _chips('Possession needed', ['Ready', '6 months', '1 year', 'Any time'], possession, (x) => setState(() => possession = x)),
        _chips('Home loan needed?', ['Yes', 'No', 'Not sure'], loan, (x) => setState(() => loan = x)),
        _chips('Interest level', ['Hot', 'Warm', 'Cold'], level, (x) => setState(() => level = x)),
        TextField(controller: campaign, decoration: InputDecoration(labelText: L.t('Campaign'))),
        ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(L.t('Next Followup Date')), subtitle: Text(next == null ? '—' : dts(next!.toIso8601String())), onTap: () async { final d = await pickDateTime(c, initial: next ?? DateTime.now().add(const Duration(days: 1))); if (d != null) setState(() => next = d); }),
        CheckboxListTile(contentPadding: EdgeInsets.zero, value: consent, onChanged: (v) => setState(() => consent = v ?? false), title: Text(L.t('Customer agreed to get WhatsApp / SMS updates'), style: const TextStyle(fontSize: 13))),
      ])),
      const SizedBox(height: 18),
      FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE5332A), padding: const EdgeInsets.symmetric(vertical: 14)), onPressed: busy || dup != null ? null : () async {
        final e = <String>{}; if (name.text.trim().isEmpty) e.add('name'); if (phone.text.replaceAll(RegExp(r'\D'), '').length < 10) e.add('phone'); for (final x in {'wa': wa, 'alt': alt}.entries) { final d = x.value.text.replaceAll(RegExp(r'\D'), ''); if (d.isNotEmpty && d.length != 10) e.add(x.key); } if (email.text.trim().isNotEmpty && !RegExp(r'^\S+@\S+\.\S+$').hasMatch(email.text.trim())) e.add('email'); setState(() => errs = e); if (e.isNotEmpty) { toast(c, L.t('Please fill the fields marked in red'), error: true); return; }
        setState(() => busy = true);
        try { final r = await Api.I.post('/crm/leads', {'name': name.text.trim(), 'phone': phone.text.trim(), 'source': source, if (project != null) 'project_id': project, if (budget != null) 'budget': budget, if (interest != null) 'interest': interest, if (note.text.trim().isNotEmpty) 'note': note.text.trim(), if (email.text.trim().isNotEmpty) 'email': email.text.trim(), if (city.text.trim().isNotEmpty) 'city': city.text.trim(),
            'details': {if (wa.text.trim().isNotEmpty) 'whatsapp': wa.text.trim(), if (alt.text.trim().isNotEmpty) 'alt_phone': alt.text.trim(), if (company.text.trim().isNotEmpty) 'company': company.text.trim(), if (config != null) 'config': config, if (bmax.text.trim().isNotEmpty) 'budget_max': (double.tryParse(bmax.text.trim()) ?? 0) * 100000,
              if (purpose != null) 'purpose': purpose, if (possession != null) 'possession': possession, if (loan != null) 'loan': loan, if (level != null) 'interest_level': level, if (campaign.text.trim().isNotEmpty) 'campaign': campaign.text.trim(), if (next != null) 'next_followup_at': next!.toUtc().toIso8601String(), 'consent': consent, if (note.text.trim().isNotEmpty) 'remark': note.text.trim()}});
          if (c.mounted) { toast(c, '${L.t('Lead added')} #${r['id']}'); Navigator.pop(c, true); } } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); }
        if (mounted) setState(() => busy = false); }, child: Text(L.t('Submit'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
    ]))]); }));
}

/// "Add New Site Visit" – the same form as the office CRM. A wrong / empty field turns red (instead of one "fill all fields" popup).
class VisitFormPage extends StatefulWidget { final Map? lead; const VisitFormPage({super.key, this.lead}); @override State<VisitFormPage> createState() => _VisitS(); }
class _VisitS extends State<VisitFormPage> {
  Map? lead; final name = TextEditingController(), phone = TextEditingController(), email = TextEditingController(), prof = TextEditingController(), addr = TextEditingController(), remark = TextEditingController();
  DateTime? dob; int? project, by; num? budget; String? interest, source, status; DateTime? next; bool more = false, busy = false; Set<String> errs = {};
  @override void initState() { super.initState(); if (widget.lead != null) setLead(widget.lead!); }
  void setLead(Map l) { lead = l; name.text = '${l['name'] ?? ''}'; phone.text = '${l['phone'] ?? ''}'; project = l['project_id'] as int?; source = l['source'] as String?; final b = num.tryParse('${l['budget'] ?? ''}'); budget = b; interest = l['interest'] as String?; }
  Future<void> chooseLead(BuildContext c) async {
    final l = await showModalBottomSheet<Map>(context: c, isScrollControlled: true, builder: (s) => const _LeadPicker()); if (l != null) setState(() { setLead(l); errs = {}; });
  }
  Widget sect(String t) => Padding(padding: const EdgeInsets.fromLTRB(0, 18, 0, 6), child: Row(children: [const Expanded(flex: 3, child: Divider()), const SizedBox(width: 8), Text(L.t(t), style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(width: 8), const Expanded(child: Divider())]));
  String? er(String k) => errs.contains(k) ? L.t('Required') : null;
  Future<void> submit(BuildContext c) async {
    final e = <String>{};
    if (lead == null) { if (name.text.trim().isEmpty) e.add('name'); if (phone.text.replaceAll(RegExp(r'\D'), '').length < 10) e.add('phone'); if (source == null) e.add('source'); }
    if (project == null) e.add('project_id'); if (status == null) e.add('status'); if (remark.text.trim().isEmpty) e.add('remark'); if (next == null && status != 'not_interested') e.add('next_followup_at');
    setState(() => errs = e); if (e.isNotEmpty) { toast(c, L.t('Fill the fields marked in red'), error: true); return; }
    setState(() => busy = true);
    try {
      await Api.I.post('/crm/visits', {if (lead != null) 'lead_id': lead!['id'], if (lead == null) ...{'name': name.text.trim(), 'phone': phone.text.trim(), 'source': source}, 'project_id': project, if (budget != null) 'budget': budget, if (interest != null) 'interest': interest,
        if (email.text.trim().isNotEmpty) 'email': email.text.trim(), if (prof.text.trim().isNotEmpty) 'profession': prof.text.trim(), if (addr.text.trim().isNotEmpty) 'address': addr.text.trim(), if (dob != null) 'dob': ymd(dob!),
        if (by != null) 'by_user': by, 'status': status, 'remark': remark.text.trim(), if (next != null) 'next_followup_at': next!.toUtc().toIso8601String(), if (status == 'scheduled' && next != null) 'visit_at': next!.toUtc().toIso8601String()});
      if (c.mounted) { toast(c, L.t('Site visit saved')); Navigator.pop(c, true); }
    } on ApiException catch (x) {
      final msg = x.toString(); final keys = {'name', 'phone', 'source', 'project_id', 'status', 'remark', 'next_followup_at'}.where((k) => msg.contains('$k ')).toSet();
      setState(() => errs = keys); if (c.mounted) toast(c, msg, error: true);
    } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); }
    if (mounted) setState(() => busy = false);
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Add New Site Visit')), centerTitle: true), body: FutureBuilder<Map>(future: CrmMeta.get(), builder: (c, s) {
    if (!s.hasData) return const Center(child: CircularProgressIndicator()); final m = s.data!; final staff = List<Map>.from(m['staff']); by ??= m['me']['user_id'] as int?;
    return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 30), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Select Lead'), style: const TextStyle(fontWeight: FontWeight.w600)), const SizedBox(height: 4),
      OutlinedButton(style: OutlinedButton.styleFrom(alignment: Alignment.centerLeft, padding: const EdgeInsets.all(14)), onPressed: () => chooseLead(c), child: Row(children: [Expanded(child: Text(lead == null ? L.t('Select Lead') : '${lead!['id']}-${lead!['name']}-${lead!['phone']}')), if (lead != null) SizedBox(width: 36, child: IconButton(icon: const Icon(Icons.close, size: 18), onPressed: () => setState(() { lead = null; name.clear(); phone.clear(); }))), const Icon(Icons.keyboard_arrow_down)])),
      sect('Customer Details'),
      TextField(controller: name, enabled: lead == null, decoration: InputDecoration(labelText: '${L.t('Full Name')} *', errorText: er('name'))), const SizedBox(height: 10),
      TextField(controller: phone, enabled: lead == null, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${L.t('Mobile Number')} *', prefixText: '+91 ', errorText: errs.contains('phone') ? L.t('10 digit mobile number') : null)), const SizedBox(height: 6),
      ListTile(contentPadding: EdgeInsets.zero, title: Text(L.t('Date Of Birth')), trailing: SizedBox(width: 150, child: OutlinedButton(onPressed: () async { final d = await showDatePicker(context: c, firstDate: DateTime(1940), lastDate: DateTime.now(), initialDate: dob ?? DateTime(1990)); if (d != null) setState(() => dob = d); }, child: Text(dob == null ? L.t('Select date') : dmy(ymd(dob!)))))),
      if (!more) Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: () => setState(() => more = true), icon: const Icon(Icons.add_circle_outline), label: Text(L.t('Profession, Address, Email')))),
      if (more) ...[TextField(controller: prof, decoration: InputDecoration(labelText: L.t('Profession'))), const SizedBox(height: 8), TextField(controller: addr, decoration: InputDecoration(labelText: L.t('Address'))), const SizedBox(height: 8), TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: L.t('Email')))],
      sect('Requirements'),
      DropdownButtonFormField<int>(value: project, decoration: InputDecoration(labelText: '${L.t('Project')} *', errorText: er('project_id')), items: [for (final p in m['projects']) DropdownMenuItem(value: p['id'] as int, child: Text('${p['name']}'))], onChanged: (v) => setState(() => project = v)),
      const SizedBox(height: 12), Text(L.t('Budget Upto'), style: const TextStyle(fontWeight: FontWeight.w600)), Wrap(spacing: 6, children: [for (final e in _budgets.entries) ChoiceChip(label: Text(e.value), selected: budget == e.key, onSelected: (_) => setState(() => budget = budget == e.key ? null : e.key))]),
      const SizedBox(height: 8), Text(L.t('Interested In'), style: const TextStyle(fontWeight: FontWeight.w600)), Wrap(spacing: 6, children: [for (final x in _interest) ChoiceChip(label: Text(x), selected: interest == x, onSelected: (_) => setState(() => interest = interest == x ? null : x))]),
      sect('Other Details'),
      DropdownButtonFormField<int>(value: staff.any((x) => x['id'] == by) ? by : null, decoration: InputDecoration(labelText: '${L.t('Visited by')} *'), items: [for (final x in staff) DropdownMenuItem(value: x['id'] as int, child: Text('${x['name']}'))], onChanged: (v) => setState(() => by = v)), const SizedBox(height: 10),
      DropdownButtonFormField<String>(value: source, decoration: InputDecoration(labelText: '${L.t('Source')} *', errorText: er('source')), items: [for (final x in m['sources']) DropdownMenuItem(value: '$x', child: Text('$x'))], onChanged: lead != null ? null : (v) => setState(() => source = v)), const SizedBox(height: 10),
      DropdownButtonFormField<String>(value: status, decoration: InputDecoration(labelText: '${L.t('Followup Status')} *', errorText: er('status')), items: [for (final x in (m['visit_statuses'] as List).where((x) => x != 'cancelled')) DropdownMenuItem(value: '$x', child: Text(stl('$x')))], onChanged: (v) => setState(() => status = v)), const SizedBox(height: 6),
      ListTile(contentPadding: EdgeInsets.zero, title: Text('${L.t(status == 'scheduled' ? 'Visit date & time' : 'Next Followup Date')} *', style: TextStyle(color: errs.contains('next_followup_at') ? Brand.err : null)), trailing: SizedBox(width: 170, child: OutlinedButton(style: OutlinedButton.styleFrom(side: BorderSide(color: errs.contains('next_followup_at') ? Brand.err : Colors.grey)), onPressed: () async { final d = await pickDateTime(c, initial: next); if (d != null) setState(() => next = d); }, child: Text(next == null ? L.t('Select date & time') : DateFormat('d MMM, hh:mm a').format(next!))))),
      TextField(controller: remark, maxLines: 3, decoration: InputDecoration(labelText: '${L.t('Remark')} *', hintText: L.t('Type remark here...'), errorText: er('remark'), suffixIcon: MicButton(controller: remark))),
      const SizedBox(height: 20),
      FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE5332A), padding: const EdgeInsets.symmetric(vertical: 14)), onPressed: busy ? null : () => submit(c), child: Text(L.t('Submit'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
    ]))]);
  }));
}
class _LeadPicker extends StatefulWidget { const _LeadPicker(); @override State<_LeadPicker> createState() => _LeadPickerS(); }
class _LeadPickerS extends State<_LeadPicker> {
  String q = ''; List list = [];
  Future<void> load() async { try { final r = await Api.I.get('/crm/leads?tab=open&limit=40${q.isEmpty ? '&sort=new' : '&q=${Uri.encodeComponent(q)}'}'); if (mounted) setState(() => list = List.from(r)); } catch (_) {} }
  @override void initState() { super.initState(); load(); }
  @override Widget build(BuildContext c) => SizedBox(height: MediaQuery.of(c).size.height * .75, child: Column(children: [
    Padding(padding: const EdgeInsets.all(12), child: TextField(autofocus: true, decoration: InputDecoration(hintText: L.t('Search...'), prefixIcon: const Icon(Icons.search)), onChanged: (v) { q = v.trim(); load(); })),
    Expanded(child: list.isEmpty ? Center(child: Text(L.t('Not Found'))) : ListView(children: [for (final l in list) ListTile(title: Text('${l['id']}-${l['name']}-${l['phone']}'), subtitle: Text(stl('${l['status']}')), onTap: () => Navigator.pop(c, l))])),
  ]));
}

/* ======================================================================== site visits */
class VisitsPage extends StatefulWidget { final String tab; const VisitsPage({super.key, this.tab = 'upcoming'}); @override State<VisitsPage> createState() => _VisitsS(); }
class _VisitsS extends State<VisitsPage> {
  late String tab = widget.tab; int k = 0;
  @override Widget build(BuildContext c) {
    final tabs = {'upcoming': 'Upcoming Visit', 'today': 'Today', 'pending': 'Not updated', '': 'All Visit'};
    return Scaffold(appBar: AppBar(title: Text(L.t('Site visits'))),
      floatingActionButton: FloatingActionButton(heroTag: 'visit_add', backgroundColor: Brand.orange, onPressed: () async { await open(c, const VisitFormPage()); setState(() => k++); }, child: const Icon(Icons.add, color: Colors.white)),
      body: Column(children: [
        SingleChildScrollView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(10), child: Row(children: [for (final e in tabs.entries) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(label: Text(L.t(e.value)), selected: tab == e.key, onSelected: (_) => setState(() => tab = e.key)))])),
        Expanded(child: Loader<List>(key: ValueKey('$tab$k'), load: () async => List.from(await Api.I.get('/crm/visits?tab=$tab')), builder: (c, list, reload) => list.isEmpty ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('No More Data Available !')))]) : ListView(padding: const EdgeInsets.fromLTRB(10, 0, 10, 90), children: [for (final v in list) Card(margin: const EdgeInsets.only(bottom: 10), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Expanded(child: InkWell(onTap: () async { await open(c, LeadPage(id: v['lead_id'])); setState(() => k++); }, child: Text('${v['lead_name']}'.toUpperCase(), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)))), stChip('${v['status']}')]),
          const SizedBox(height: 4),
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [Expanded(child: Text('${L.t('Phone')}: ${v['phone']}\n${L.t('Date')}: ${dts(v['visit_at'])}\n${L.t('Visited by')}: ${v['by_name'] ?? '—'}\n${L.t('Source')}: ${v['source']}\n${L.t('Project')}: ${v['project'] ?? '—'}${v['remark'] != null ? '\n${v['remark']}' : ''}', style: const TextStyle(height: 1.45))),
            SizedBox(width: 44, height: 44, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () => waNo('${v['phone']}'), icon: waIcon())), const SizedBox(width: 6), SizedBox(width: 48, height: 48, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF1D5FE8)), onPressed: () => callNo('${v['phone']}'), icon: const Icon(Icons.call, color: Colors.white)))]),
          if (v['status'] == 'scheduled') Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 8, children: [
            for (final e in {'done_good': 'Visit done ✓', 'warm': 'Warm', 'cold': 'Cold', 'not_interested': 'Not interested'}.entries) OutlinedButton(onPressed: () async {
              final r = await askReason(c, title: L.t(e.value), hint: L.t('What did the customer say?'), icon: Icons.location_on_outlined, required: false); if (r == null || !c.mounted) return;
              try { await Api.I.patch('/crm/visits/${v['id']}', {'status': e.key, if (r.isNotEmpty) 'remark': r}); if (c.mounted) toast(c, L.t('Visit updated')); setState(() => k++); } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); } }, child: Text(L.t(e.value)))])),
        ])))]))),
      ]));
  }
}

/* ======================================================================== inventory */
class InventoryPage extends StatefulWidget { final Map? bookFor; const InventoryPage({super.key, this.bookFor}); @override State<InventoryPage> createState() => _InvS(); }
class _InvS extends State<InventoryPage> {
  bool jumped = false;
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(widget.bookFor != null ? '${L.t('Book')} – ${widget.bookFor!['name']}' : L.t('Inventory'))), body: Loader<List>(load: () async => List.from(await Api.I.get('/crm/projects')), builder: (c, ps, reload) {
    if (widget.bookFor?['project_id'] != null) { final p = ps.where((x) => x['id'] == widget.bookFor!['project_id']).toList(); if (p.isNotEmpty && !jumped) { jumped = true; WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) Navigator.pushReplacement(c, MaterialPageRoute(builder: (_) => UnitsPage(type: '${p.first['crm_type'] ?? ''}', projects: ps, start: p.first['id'] as int, bookFor: widget.bookFor))); }); } }
    return ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: GridView.count(crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 12, crossAxisSpacing: 12, children: [
      for (final e in _ptypes.entries) Builder(builder: (_) { final n = ps.where((p) => p['crm_type'] == e.key).length; final v = e.value;
        return InkWell(borderRadius: BorderRadius.circular(26), onTap: () async { if (n == 0) { toast(c, L.t('No project of this type yet')); return; } await open(c, UnitsPage(type: e.key, projects: ps, bookFor: widget.bookFor)); reload(); },
          child: Container(decoration: BoxDecoration(color: (v[2] as Color), borderRadius: BorderRadius.circular(26)), child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(v[1] as IconData, size: 54, color: Colors.black87), const SizedBox(height: 8), Text(L.t(v[0] as String), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: Colors.black87)), Text(n == 0 ? '—' : '$n ${L.t('project')}', style: const TextStyle(fontSize: 12, color: Colors.black54))]))); }),
    ])), if (ps.any((p) => p['crm_type'] == null)) ...[const SizedBox(height: 14), Section(L.t('Other projects')), for (final p in ps.where((p) => p['crm_type'] == null)) Card(child: ListTile(title: Text('${p['name']}'), subtitle: Text('${p['available']} ${L.t('free')} / ${p['total']}'), onTap: () async { await open(c, UnitsPage(type: '', projects: ps, start: p['id'] as int, bookFor: widget.bookFor)); reload(); }))]]);
  }));
}
class UnitsPage extends StatefulWidget { final String type; final List projects; final int? start; final Map? bookFor; const UnitsPage({super.key, required this.type, required this.projects, this.start, this.bookFor}); @override State<UnitsPage> createState() => _UnitsS(); }
class _UnitsS extends State<UnitsPage> {
  late List ps = widget.projects.where((p) => widget.type.isEmpty ? (widget.start == null || p['id'] == widget.start) : p['crm_type'] == widget.type).toList();
  late int? pid = widget.start ?? (ps.isNotEmpty ? ps.first['id'] as int : null); String st = ''; String face = ''; int k = 0; String cfg = ''; bool floors = false;
  Color col(String s) => switch (s) { 'available' => const Color(0xFFDCF5E3), 'hold' => const Color(0xFFFFF1C7), 'booked' => const Color(0xFFFFDCCB), 'sold' => const Color(0xFFDDE5FF), 'blocked' => const Color(0xFFE5E7EB), _ => const Color(0xFFE5E7EB) };
  Color edge(String s) => switch (s) { 'available' => const Color(0xFF16A34A), 'hold' => const Color(0xFFD97706), 'booked' => const Color(0xFFE97039), 'sold' => const Color(0xFF2563EB), _ => const Color(0xFF9CA3AF) };
  Future<void> unitSheet(BuildContext c, Map u, Map p) async {
    await showModalBottomSheet(context: c, builder: (s) => SafeArea(child: Padding(padding: const EdgeInsets.all(18), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('${p['name']} · ${u['label']}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), Text('${u['config'] ?? ''} · ${u['area_sqft'] ?? '—'} sq ft · ${u['facing'] ?? ''}', style: TextStyle(color: Theme.of(s).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 8), Row(children: [Text(u['rate'] != null ? inr(u['rate']) : '—', style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800)), const Spacer(), stChip('${u['status']}')]),
      if (u['buyer_name'] != null) Text('${L.t('Buyer')}: ${u['buyer_name']}'), if (u['hold_by_name'] != null) Text('${L.t('On hold by')} ${u['hold_by_name']} · ${dts(u['hold_until'])}'),
      const SizedBox(height: 12),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (['available', 'hold'].contains(u['status'])) FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.ok, minimumSize: const Size(0, 46)), onPressed: () async { Navigator.pop(s); if (await bookSheet(c, u, p, widget.bookFor) == true && mounted) { setState(() => k++); if (widget.bookFor != null && c.mounted) Navigator.pop(c); } }, icon: const Icon(Icons.verified), label: Text(L.t('Book now'))),
        if (u['status'] == 'available') OutlinedButton(onPressed: () async { try { await Api.I.patch('/crm/units/${u['id']}', {'status': 'hold', 'hold_hours': 48}); if (s.mounted) Navigator.pop(s); if (c.mounted) toast(c, L.t('On hold for 48 hours')); setState(() => k++); } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); } }, child: Text(L.t('Hold 48 h'))),
        if (u['status'] == 'hold') OutlinedButton(onPressed: () async { try { await Api.I.patch('/crm/units/${u['id']}', {'status': 'available'}); if (s.mounted) Navigator.pop(s); setState(() => k++); } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); } }, child: Text(L.t('Release'))),
        OutlinedButton.icon(onPressed: () => waNo('', '${p['name']} – ${u['label']}: ${u['config'] ?? ''}, ${u['area_sqft'] ?? ''} sq ft, ${u['facing'] ?? ''} facing, ${u['rate'] != null ? inr(u['rate']) : ''}'), icon: const Icon(Icons.share), label: Text(L.t('Share'))),
      ]),
      const SizedBox(height: 10),
      // full cost to the buyer (same charge engine as quotations and bookings)
      FutureBuilder(future: Api.I.post('/crm/projects/${p['id']}/charges/preview', {'unit_id': u['id'], if (u['rate'] != null) 'agreement': u['rate']}), builder: (s2, snap) {
        if (snap.hasError || !snap.hasData) return const SizedBox.shrink();
        final r = Map.from(snap.data as Map); final ch = List.from(r['charges'] ?? []); if (ch.isEmpty) return const SizedBox.shrink();
        return ExpansionTile(tilePadding: EdgeInsets.zero, title: Text('${L.t('Full cost')}: ${inr(r['total'])}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(L.t('Price + GST, stamp duty and other charges')),
          children: [for (final x in ch) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [Expanded(child: Text('${x['name']}')), Text(inr(x['amount']), style: const TextStyle(fontWeight: FontWeight.w700))]))]); }),
      if (canDo(['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'])) TextButton.icon(onPressed: () { Navigator.pop(s); open(c, ProjectCenterPage(id: p['id'] as int)); }, icon: const Icon(Icons.dashboard_customize_outlined), label: Text(L.t('Project details'))),
    ]))));
  }
  @override Widget build(BuildContext c) {
    final p = ps.firstWhere((x) => x['id'] == pid, orElse: () => ps.isEmpty ? {} : ps.first) as Map;
    return Scaffold(appBar: AppBar(title: Text(widget.type.isEmpty ? '${p['name'] ?? ''}' : L.t('${_ptypes[widget.type]?[0] ?? ''}')), actions: [if (pid != null) TextButton.icon(onPressed: () async { await Navigator.push(c, MaterialPageRoute(builder: (_) => SitePlanPage(project: p, onUnit: (cc, u) => unitSheet(cc, u, p)))); if (mounted) setState(() => k++); }, icon: const Icon(Icons.map_outlined), label: Text(L.t('Site plan')))]),
      body: pid == null ? Center(child: Text(L.t('Not Found'))) : Column(children: [
        SingleChildScrollView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(10, 8, 10, 0), child: Row(children: [for (final e in {'': 'All', 'available': 'Available', 'hold': 'Hold', 'booked': 'Booked', 'sold': 'Sold'}.entries) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(label: Text('${L.t(e.value)}${e.key.isEmpty ? '' : ' ${p[e.key] ?? ''}'}'), selected: st == e.key, onSelected: (_) => setState(() => st = e.key)))])),
        Padding(padding: const EdgeInsets.fromLTRB(10, 6, 10, 4), child: Row(children: [
          Expanded(child: DropdownButtonFormField<int>(isExpanded: true, value: pid, decoration: InputDecoration(labelText: L.t('Project'), isDense: true), items: [for (final x in ps) DropdownMenuItem(value: x['id'] as int, child: Text('${x['name']}', overflow: TextOverflow.ellipsis))], onChanged: (v) => setState(() => pid = v))), const SizedBox(width: 8),
          SizedBox(width: 130, child: DropdownButtonFormField<String>(value: face, decoration: InputDecoration(labelText: L.t('Facing'), isDense: true), items: [DropdownMenuItem(value: '', child: Text(L.t('All facing'))), for (final f in ['East', 'West', 'North', 'South']) DropdownMenuItem(value: f, child: Text(f))], onChanged: (v) => setState(() => face = v ?? '')))])),
        Expanded(child: Loader<List>(key: ValueKey('$pid$k'), load: () async => List.from(await Api.I.get('/crm/projects/$pid/units')), builder: (c, us, reload) {
          final cfgs = <String>{for (final u in us) if ('${u['config'] ?? ''}'.isNotEmpty) '${u['config']}'}.toList()..sort();
          final list = us.where((u) => (st.isEmpty || u['status'] == st) && (face.isEmpty || u['facing'] == face) && (cfg.isEmpty || '${u['config']}' == cfg)).toList();
          final bar = Padding(padding: const EdgeInsets.fromLTRB(10, 0, 10, 4), child: Row(children: [
            Expanded(child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
              for (final e in {'available': 'Available', 'hold': 'Hold', 'booked': 'Booked', 'sold': 'Sold'}.entries) Padding(padding: const EdgeInsets.only(right: 10), child: Row(children: [Container(width: 11, height: 11, decoration: BoxDecoration(color: col(e.key), border: Border.all(color: edge(e.key), width: 2), borderRadius: BorderRadius.circular(3))), const SizedBox(width: 4), Text(L.t(e.value), style: const TextStyle(fontSize: 11.5))])),
              if (cfgs.length > 1) ...[const SizedBox(width: 6), for (final x in ['', ...cfgs]) Padding(padding: const EdgeInsets.only(right: 5), child: ChoiceChip(visualDensity: VisualDensity.compact, label: Text(x.isEmpty ? L.t('All types') : x, style: const TextStyle(fontSize: 12)), selected: cfg == x, onSelected: (_) => setState(() => cfg = x)))]]))),
            IconButton(tooltip: L.t('Floor-wise'), onPressed: () => setState(() => floors = !floors), icon: Icon(floors ? Icons.grid_view : Icons.apartment)),
            IconButton(tooltip: L.t('3D view'), icon: const Icon(Icons.view_in_ar), onPressed: () async {
              try { final r = await Api.I.post('/crm/projects/$pid/share3d', {}); final url = '${Api.I.server}/p3d/?t=${r['token']}';
                if (!c.mounted) return;
                await showModalBottomSheet(context: c, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
                  ListTile(leading: const Icon(Icons.view_in_ar), title: Text(L.t('Open 3D view')), subtitle: Text(L.t('Turn with your finger, pinch to zoom')), onTap: () { Navigator.pop(s); launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication); }),
                  ListTile(leading: waIcon(color: const Color(0xFF25D366)), title: Text(L.t('Send 3D link to client')), onTap: () { Navigator.pop(s); waNo('', 'See the project in 3D – green units are available: $url'); }),
                ])));
              } catch (e) { if (c.mounted) toast(c, '$e', error: true); } }),
            IconButton(tooltip: L.t('Share available units'), onPressed: () { final av = us.where((u) => u['status'] == 'available').toList();
              waNo('', '${p['name']} – ${L.t('Available units')} (${av.length})\n${av.take(60).map((u) => '• ${u['label']} ${u['config'] ?? ''} ${u['area_sqft'] != null ? '${u['area_sqft']} sq ft' : ''} ${u['rate'] != null ? crs(u['rate']) : ''}').join('\n')}'); }, icon: const Icon(Icons.share_outlined))]));
          final word = widget.type == 'apartment' ? L.t('Flat') : (widget.type == 'plot' || widget.type == 'commercial') ? L.t('Plot') : L.t('Unit No');
          if (list.isEmpty) return Column(children: [bar, Expanded(child: ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('Not Found')))]))]);
          String short(Map u) => '${u['label']}'.replaceFirst(RegExp(r'^(Plot|Unit|Flat)\s*', caseSensitive: false), '');
          Widget tile(Map u, {bool small = false}) => InkWell(borderRadius: BorderRadius.circular(10), onTap: () => unitSheet(c, u, p), child: Container(
            decoration: BoxDecoration(color: col('${u['status']}'), borderRadius: BorderRadius.circular(10), border: Border(left: BorderSide(color: edge('${u['status']}'), width: 4))), padding: const EdgeInsets.fromLTRB(7, 4, 4, 4),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
              Text(small ? short(u) : '$word ${short(u)}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: Colors.black87)),
              if (!small || u['config'] != null) Text([if (u['config'] != null) '${u['config']}', if (!small && u['area_sqft'] != null) '${u['area_sqft']} sq ft', if (!small && u['rate'] != null) crs(u['rate'])].join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, color: Colors.black54))])));
          // floor-wise: one row per floor, top floor first (like the building), grouped by block / wing / tower
          Widget floorView() { final blocks = <String, Map<int, List>>{};
            for (final u in list) { final b = '${u['block'] ?? ''}'; final f = (u['floor'] as num?)?.toInt() ?? 0; blocks.putIfAbsent(b, () => {}).putIfAbsent(f, () => []).add(u); }
            return ListView(padding: const EdgeInsets.fromLTRB(10, 4, 10, 80), children: [for (final b in blocks.keys.toList()..sort()) ...[
              if (b.isNotEmpty || blocks.length > 1) Padding(padding: const EdgeInsets.fromLTRB(2, 10, 2, 6), child: Text(b.isEmpty ? L.t('Other units') : '${L.t('Block')} $b', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
              for (final f in (blocks[b]!.keys.toList()..sort((a, z) => z.compareTo(a)))) Padding(padding: const EdgeInsets.only(bottom: 6), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Container(width: 44, height: 44, alignment: Alignment.center, decoration: BoxDecoration(color: Brand.navy, borderRadius: BorderRadius.circular(10)), child: Text(f == 0 ? 'G' : '$f', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))),
                const SizedBox(width: 6),
                Expanded(child: SizedBox(height: 44, child: ListView(scrollDirection: Axis.horizontal, children: [for (final u in (blocks[b]![f]!..sort((a, z) => '${a['label']}'.compareTo('${z['label']}')))) Padding(padding: const EdgeInsets.only(right: 5), child: SizedBox(width: 74, child: tile(u, small: true)))])))]))]]); }
          return Stack(children: [
            Column(children: [bar, Expanded(child: floors ? floorView() : GridView.count(padding: const EdgeInsets.fromLTRB(10, 2, 10, 80), crossAxisCount: MediaQuery.of(c).size.width > 600 ? 5 : 3, mainAxisSpacing: 7, crossAxisSpacing: 7, childAspectRatio: 1.9, children: [for (final u in list) tile(u)]))]),
            Positioned(left: 0, right: 0, bottom: 14, child: Center(child: FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFF3DBB6E), minimumSize: const Size(0, 46)), onPressed: () => showModalBottomSheet(context: c, builder: (s) => SafeArea(child: Padding(padding: const EdgeInsets.all(18), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${p['name']}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), Text('${p['location'] ?? ''}'), const SizedBox(height: 10),
              for (final e in {'Total units': p['total'], 'Available': p['available'], 'Booked': p['booked'], 'Sold': p['sold'], 'Price from': p['price_from'] != null ? crs(p['price_from']) : '—', 'Construction': '${p['progress_pct'] ?? 0}%'}.entries) ListTile(dense: true, contentPadding: EdgeInsets.zero, title: Text(L.t(e.key)), trailing: Text('${e.value ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w800))),
            ])))), child: Text(L.t('Show Project Details'))))),
          ]);
        })),
      ]));
  }
}

/// Book a unit from the phone: buyer, price, agreement value, project plan or this client's own plan, payments already received.
Future<bool?> bookSheet(BuildContext context, Map u, Map p, Map? lead) async {
  final meta = await CrmMeta.get(); if (!context.mounted) return null;
  List plans = []; try { plans = List.from(await Api.I.get('/crm/plans?project_id=${p['id']}')); } catch (_) {}
  if (!context.mounted) return null;
  final name = TextEditingController(text: '${lead?['name'] ?? ''}'), phone = TextEditingController(text: '${lead?['phone'] ?? ''}'), disc = TextEditingController(text: '0'), agr = TextEditingController(), price = TextEditingController(text: u['rate'] == null ? '' : '${(u['rate'] as num).round()}');
  String? err; bool busy = false; bool own = false; int? planId = plans.isNotEmpty ? plans.first['id'] as int : null;
  final today = DateTime.now().toIso8601String().substring(0, 10);
  // own plan rows: name, %, when (booking / stage / days)
  final stages = <Map<String, dynamic>>[];
  final pays = <Map<String, dynamic>>[{'date': today, 'amt': TextEditingController(), 'mode': 'RTGS', 'ref': TextEditingController(), 'bank': TextEditingController(), 'l4': TextEditingController()}];
  num net() => (num.tryParse(price.text) ?? 0) - (num.tryParse(disc.text) ?? 0);
  void fillFromPlan() { stages.clear(); final pl = plans.firstWhere((x) => x['id'] == planId, orElse: () => null);
    for (final st in (pl?['stages'] as List? ?? [{'name': 'Booking amount', 'pct': 10, 'when': 'booking'}, {'name': 'Balance', 'pct': 90, 'when': 'stage'}])) {
      stages.add({'name': TextEditingController(text: '${st['name']}'), 'pct': TextEditingController(text: '${st['pct']}'), 'when': st['when'] == 'days' ? 'days' : st['when'] == 'booking' ? 'booking' : 'stage', 'days': TextEditingController(text: '${st['days'] ?? 30}')}); } }
  num pctTotal() => stages.fold<num>(0, (a, x) => a + (num.tryParse((x['pct'] as TextEditingController).text) ?? 0));
  Widget head(String n, String t) => Padding(padding: const EdgeInsets.only(top: 14, bottom: 8), child: Row(children: [CircleAvatar(radius: 11, backgroundColor: Brand.orange, child: Text(n, style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w800))), const SizedBox(width: 8), Text(L.t(t), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))]));
  return showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 6, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text('${L.t('Book')} ${p['name']} · ${u['label']}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
    head('1', 'Buyer'),
    TextField(controller: name, decoration: InputDecoration(labelText: '${L.t('Buyer name')} *')), const SizedBox(height: 8),
    TextField(controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${L.t('Mobile Number')} *', prefixText: '+91 ')),
    head('2', 'Price & agreement value'),
    Row(children: [Expanded(child: TextField(controller: price, keyboardType: TextInputType.number, onChanged: (_) => set(() {}), decoration: InputDecoration(labelText: L.t('Price (₹)')))), const SizedBox(width: 8), Expanded(child: TextField(controller: disc, keyboardType: TextInputType.number, onChanged: (_) => set(() {}), decoration: InputDecoration(labelText: L.t('Discount (₹)'))))]), const SizedBox(height: 8),
    TextField(controller: agr, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Agreement value (₹, registered)'))),
    Padding(padding: const EdgeInsets.only(top: 6), child: Text('${L.t('Deal value')}: ${inr(net())}', style: const TextStyle(fontWeight: FontWeight.w800, color: Brand.orange))),
    head('3', 'Payment plan of this client'),
    Row(children: [Expanded(child: ChoiceChip(label: Center(child: Text(L.t('Project plan'))), selected: !own, onSelected: (_) => set(() => own = false))), const SizedBox(width: 8),
      Expanded(child: ChoiceChip(label: Center(child: Text(L.t('Own plan'))), selected: own, onSelected: (_) => set(() { own = true; if (stages.isEmpty) fillFromPlan(); })))]), const SizedBox(height: 8),
    if (!own && plans.isNotEmpty) DropdownButtonFormField<int>(value: planId, isExpanded: true, decoration: InputDecoration(labelText: L.t('Plan')), items: [for (final x in plans) DropdownMenuItem(value: x['id'] as int, child: Text('${x['name']} (${(x['stages'] as List).map((s) => s['pct']).join('/')})', overflow: TextOverflow.ellipsis))], onChanged: (v) => set(() => planId = v)),
    if (own) ...[
      for (final (i, st) in stages.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: Row(children: [
        Expanded(flex: 5, child: TextField(controller: st['name'] as TextEditingController, decoration: InputDecoration(isDense: true, labelText: '${i + 1}. ${L.t('Instalment')}'))), const SizedBox(width: 6),
        SizedBox(width: 62, child: TextField(controller: st['pct'] as TextEditingController, keyboardType: TextInputType.number, onChanged: (_) => set(() {}), decoration: const InputDecoration(isDense: true, labelText: '%'))), const SizedBox(width: 6),
        Expanded(flex: 4, child: DropdownButtonFormField<String>(value: st['when'] as String, isExpanded: true, decoration: const InputDecoration(isDense: true), items: [for (final e in {'booking': 'At booking', 'days': 'Days after', 'stage': 'On stage'}.entries) DropdownMenuItem(value: e.key, child: Text(L.t(e.value), overflow: TextOverflow.ellipsis))], onChanged: (v) => set(() => st['when'] = v ?? 'stage'))),
        if (st['when'] == 'days') SizedBox(width: 52, child: TextField(controller: st['days'] as TextEditingController, keyboardType: TextInputType.number, decoration: const InputDecoration(isDense: true, labelText: 'days'))),
        IconButton(icon: const Icon(Icons.close, size: 18), onPressed: () => set(() => stages.removeAt(i)))])),
      Row(children: [TextButton.icon(onPressed: () => set(() => stages.add({'name': TextEditingController(), 'pct': TextEditingController(text: '${(100 - pctTotal()).clamp(0, 100)}'), 'when': 'stage', 'days': TextEditingController(text: '30')})), icon: const Icon(Icons.add), label: Text(L.t('Add instalment'))), const Spacer(),
        Text('${pctTotal()}% = ${inr(net() * pctTotal() / 100)}', style: TextStyle(fontWeight: FontWeight.w800, color: (pctTotal() - 100).abs() < 0.01 ? Brand.ok : Brand.err))]),
    ],
    head('4', 'Payments received till now'),
    for (final (i, py) in pays.indexed) ...[Padding(padding: const EdgeInsets.only(bottom: 4), child: Row(children: [
      InkWell(onTap: () async { final d = await showDatePicker(context: s, firstDate: DateTime(2015), lastDate: DateTime.now(), initialDate: DateTime.tryParse('${py['date']}') ?? DateTime.now()); if (d != null) set(() => py['date'] = d.toIso8601String().substring(0, 10)); },
        child: Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12), decoration: BoxDecoration(border: Border.all(color: Colors.black26), borderRadius: BorderRadius.circular(10)), child: Text('${py['date']}'.substring(5), style: const TextStyle(fontWeight: FontWeight.w700)))), const SizedBox(width: 6),
      Expanded(child: TextField(controller: py['amt'] as TextEditingController, keyboardType: TextInputType.number, decoration: InputDecoration(isDense: true, labelText: L.t('Amount ₹')))), const SizedBox(width: 6),
      SizedBox(width: 96, child: DropdownButtonFormField<String>(value: py['mode'] as String, isExpanded: true, decoration: const InputDecoration(isDense: true), items: [for (final x in meta['pay_modes']) DropdownMenuItem(value: '$x', child: Text('$x', overflow: TextOverflow.ellipsis))], onChanged: (v) => set(() => py['mode'] = v ?? 'RTGS'))),
      IconButton(icon: const Icon(Icons.close, size: 18), onPressed: () => set(() => pays.removeAt(i)))])),
    Padding(padding: const EdgeInsets.only(bottom: 10), child: Row(children: [
      Expanded(flex: 3, child: TextField(controller: py['ref'] as TextEditingController, decoration: InputDecoration(isDense: true, labelText: L.t(py['mode'] == 'Cheque' || py['mode'] == 'DD' ? 'Cheque no.' : 'UTR / txn no.')))), const SizedBox(width: 6),
      Expanded(flex: 3, child: TextField(controller: py['bank'] as TextEditingController, decoration: InputDecoration(isDense: true, labelText: L.t("Payer's bank")))), const SizedBox(width: 6),
      Expanded(flex: 2, child: TextField(controller: py['l4'] as TextEditingController, keyboardType: TextInputType.number, maxLength: 4, decoration: InputDecoration(isDense: true, counterText: '', labelText: L.t('A/c last 4'))))]))],
    Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: () => set(() => pays.add({'date': today, 'amt': TextEditingController(), 'mode': pays.isEmpty ? 'RTGS' : pays.last['mode'], 'ref': TextEditingController(), 'bank': TextEditingController(), 'l4': TextEditingController()})), icon: const Icon(Icons.add), label: Text(L.t('Add payment')))),
    if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Brand.err))),
    const SizedBox(height: 14),
    FilledButton(style: FilledButton.styleFrom(backgroundColor: Brand.orange, padding: const EdgeInsets.symmetric(vertical: 14)), onPressed: busy ? null : () async {
      if (name.text.trim().isEmpty || phone.text.replaceAll(RegExp(r'\D'), '').length < 10) { set(() => err = L.t('Buyer name and 10 digit mobile needed')); return; }
      if (own && (pctTotal() - 100).abs() > 0.01) { set(() => err = L.t('Instalments must add up to 100%')); return; }
      set(() => busy = true);
      final payments = [for (final py in pays) if ((num.tryParse((py['amt'] as TextEditingController).text) ?? 0) > 0) {'paid_on': py['date'], 'amount': num.parse((py['amt'] as TextEditingController).text), 'mode': py['mode'],
        if ((py['ref'] as TextEditingController).text.trim().isNotEmpty) (py['mode'] == 'Cheque' || py['mode'] == 'DD' ? 'instrument_no' : 'reference'): (py['ref'] as TextEditingController).text.trim(),
        if ((py['bank'] as TextEditingController).text.trim().isNotEmpty) 'payer_bank': (py['bank'] as TextEditingController).text.trim(),
        if (RegExp(r'^\d{4}$').hasMatch((py['l4'] as TextEditingController).text.trim())) 'payer_acc_last4': (py['l4'] as TextEditingController).text.trim()}];
      final custom = own ? [for (final st in stages) {'stage': (st['name'] as TextEditingController).text.trim(), 'pct': num.tryParse((st['pct'] as TextEditingController).text) ?? 0, 'when': st['when'], if (st['when'] == 'days') 'days': num.tryParse((st['days'] as TextEditingController).text) ?? 30}] : null;
      try { await Api.I.post('/crm/bookings', {'unit_id': u['id'], if (lead != null) 'lead_id': lead['id'], 'buyer_name': name.text.trim(), 'phone': phone.text.trim(), if (num.tryParse(price.text) != null) 'price': num.parse(price.text), 'discount': num.tryParse(disc.text) ?? 0,
          if (num.tryParse(agr.text) != null) 'agreement_value': num.parse(agr.text), if (!own && planId != null) 'plan_id': planId, if (custom != null) 'custom_stages': custom, 'payments': payments});
        if (s.mounted) { Navigator.pop(s, true); toast(context, L.t('Booked 🎉')); } } catch (x) { set(() { err = x.toString(); busy = false; }); } }, child: Text(L.t('Confirm booking'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
  ])))));
}

/* ======================================================================== bookings */
class BookingsPage extends StatelessWidget {
  const BookingsPage({super.key});
  @override Widget build(BuildContext c) => const BookingsDashPage();
}

/* ======================================================================== telecalling */
class TelecallPage extends StatefulWidget { const TelecallPage({super.key}); @override State<TelecallPage> createState() => _TeleS(); }
class _TeleS extends State<TelecallPage> {
  int k = 0; bool called = false; DateTime? t0;
  Future<void> done(BuildContext c, Map l, String o) async {
    DateTime? at; if (o == 'interested') { at = await pickDateTime(c, initial: DateTime.now().add(const Duration(days: 2))); if (at == null || !c.mounted) return; }
    final sec = t0 == null ? 0 : DateTime.now().difference(t0!).inSeconds;
    try { await Api.I.post('/crm/leads/${l['id']}/call', {'outcome': o, 'duration_sec': o == 'not_reachable' ? 0 : (sec < 15 ? 15 : sec), if (at != null) 'visit_at': at.toUtc().toIso8601String()});
      if (c.mounted) toast(c, L.t(o == 'interested' ? 'Site visit fixed – sales person informed' : 'Saved – next lead')); setState(() { called = false; t0 = null; k++; }); } catch (x) { if (c.mounted) toast(c, x.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Telecalling'))), body: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/crm/telecall/queue'), await Api.I.get('/crm/telecall/stats')], builder: (c, r, reload) {
    final q = List.from(r[0]); final s = Map.from(r[1]);
    Widget stat(String t, dynamic v) => Expanded(child: Column(children: [Text('$v', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), Text(L.t(t), style: const TextStyle(fontSize: 11.5))]));
    return ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Row(children: [stat('Calls', s['calls']), stat('Connected', s['connected']), stat('Interested', s['interested']), stat('Queue', q.length)]))),
      if (q.isEmpty) Padding(padding: const EdgeInsets.all(40), child: Column(children: [const Text('🎉', style: TextStyle(fontSize: 44)), Text(L.t('Queue finished'), style: const TextStyle(fontWeight: FontWeight.w800))]))
      else ...[Builder(builder: (_) { final l = q.first as Map; return Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [Avatar(name: '${l['name']}', size: 50), const SizedBox(width: 12), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${l['name']}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), Text('#${l['id']} · ${l['source']}'), const SizedBox(height: 3), Row(children: [stChip('${l['status']}'), const SizedBox(width: 6), scoreChip(l['score'])])]))]),
        const SizedBox(height: 10), Text('${L.t('Project')}: ${l['project'] ?? '—'}   ${L.t('Budget')}: ${l['budget'] != null ? crs(l['budget']) : '—'}'),
        if (l['last_note'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${L.t('Last')}: ${l['last_note']}', style: TextStyle(color: Theme.of(c).colorScheme.onSurfaceVariant))),
        Container(margin: const EdgeInsets.only(top: 10), padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: Brand.orange.withValues(alpha: .08), borderRadius: BorderRadius.circular(12)), child: Text('“Namaste ${'${l['name']}'.split(' ').first} ji, main Shree Deshik Infra se bol raha / rahi hoon. Aapne ${l['source']} par ${l['project'] ?? 'hamare project'} ke baare mein poocha tha. Kya aap is Sunday site visit kar sakte hain?”')),
        const SizedBox(height: 14),
        if (!called) FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.ok, padding: const EdgeInsets.symmetric(vertical: 16)), onPressed: () async { setState(() { called = true; t0 = DateTime.now(); }); await callNo('${l['phone']}'); }, icon: const Icon(Icons.call), label: Text('${L.t('Call')} ${l['phone']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)))
        else ...[Text(L.t('How did the call go?'), textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)), const SizedBox(height: 6),
          for (final e in {'interested': '✅ Interested – fix site visit', 'callback': '⏰ Call back tomorrow', 'connected': '💬 Talked – keep following', 'not_reachable': '📵 Not reachable', 'not_interested': '✖ Not interested'}.entries)
            Padding(padding: const EdgeInsets.only(bottom: 6), child: OutlinedButton(style: OutlinedButton.styleFrom(alignment: Alignment.centerLeft, padding: const EdgeInsets.all(12)), onPressed: () => done(c, l, e.key), child: Text(L.t(e.value))))],
        if (!called) TextButton(onPressed: () => done(c, l, 'not_reachable'), child: Text(L.t('Skip – not reachable'))),
      ]))); }),
      Section(L.t('Next in queue')), for (final l in q.skip(1).take(8)) Card(child: ListTile(title: Text('${l['name']}'), subtitle: Text('${l['project'] ?? '—'} · ${stl('${l['status']}')}'), trailing: SizedBox(width: 40, child: scoreChip(l['score']))))],
    ]))]);
  }));
}


/// Site plan on the phone: the real layout image with every unit coloured by status (pinch to zoom, tap a unit), or the building view floor by floor.
class SitePlanPage extends StatefulWidget { final Map project; final Future<void> Function(BuildContext, Map) onUnit; const SitePlanPage({super.key, required this.project, required this.onUnit}); @override State<SitePlanPage> createState() => _SitePlanS(); }
class _SitePlanS extends State<SitePlanPage> {
  int k = 0;
  static Color col(String s) => switch (s) { 'available' => const Color(0xFF22B06B), 'hold' => const Color(0xFFF0A32F), 'booked' => const Color(0xFFE0453A), 'sold' => const Color(0xFF8E44AD), _ => const Color(0xFF98A1B3) };
  Future<void> _tap(BuildContext c, Map u) async { await widget.onUnit(c, u); if (mounted) setState(() => k++); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text('${widget.project['name']} · ${L.t('Site plan')}')), body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/projects/${widget.project['id']}/plan')), builder: (c, d, reload) {
    final p = Map.from(d['project'] ?? {}); final units = List<Map>.from((d['units'] ?? []).map((x) => Map.from(x))); final plan = Map.from(p['site_plan'] ?? {});
    final shaped = units.where((u) => u['shape'] is List && (u['shape'] as List).length == 4).toList(); final aspect = (plan['aspect'] as num?)?.toDouble() ?? .6;
    final counts = <String, int>{}; for (final u in units) { counts['${u['status']}'] = (counts['${u['status']}'] ?? 0) + 1; }
    final legend = Wrap(spacing: 6, runSpacing: 6, children: [for (final e in counts.entries) Chip(visualDensity: VisualDensity.compact, avatar: CircleAvatar(backgroundColor: col(e.key), radius: 6), label: Text('${L.t(e.key[0].toUpperCase() + e.key.substring(1))} ${e.value}'))]);
    if (shaped.isNotEmpty && p['plan_file_id'] != null) {
      return ListView(padding: const EdgeInsets.all(10), children: [legend, const SizedBox(height: 8),
        ClipRRect(borderRadius: BorderRadius.circular(12), child: InteractiveViewer(maxScale: 6, child: LayoutBuilder(builder: (c, box) { final w = box.maxWidth, h = w * aspect, sc = w / 1000;
          return GestureDetector(onTapUp: (t) { final x = t.localPosition.dx / sc, y = t.localPosition.dy / sc; for (final u in shaped) { final b = (u['shape'] as List).map((v) => (v as num).toDouble()).toList(); if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) { _tap(c, u); return; } } },
            child: SizedBox(width: w, height: h, child: Stack(children: [Positioned.fill(child: Image.network(Api.I.fileUrl('${p['plan_file_id']}'), fit: BoxFit.fill, errorBuilder: (_, __, ___) => Container(color: const Color(0xFFEEF2F7)))),
              for (final u in shaped) Builder(builder: (_) { final b = (u['shape'] as List).map((v) => (v as num).toDouble() * sc).toList(); return Positioned(left: b[0], top: b[1], width: b[2] - b[0], height: b[3] - b[1], child: IgnorePointer(child: Container(decoration: BoxDecoration(color: col('${u['status']}').withValues(alpha: .45), border: Border.all(color: col('${u['status']}'), width: 1), borderRadius: BorderRadius.circular(2))))); })]))); }))),
        const SizedBox(height: 8), Text(L.t('Pinch to zoom · tap a unit'), textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: Theme.of(c).colorScheme.onSurfaceVariant))]);
    }
    final floors = units.map((u) => (u['floor'] as num?)?.toInt() ?? 0).toSet().toList()..sort((a, b) => b.compareTo(a));
    if (units.isEmpty) return Center(child: Text(L.t('No site plan yet')));
    return ListView(padding: const EdgeInsets.all(10), children: [legend, const SizedBox(height: 8), Container(padding: const EdgeInsets.all(8), decoration: BoxDecoration(gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1D2D55), Color(0xFFE48A4C)]), borderRadius: BorderRadius.circular(14)),
      child: Column(children: [for (final f in floors) Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Row(children: [
        SizedBox(width: 44, child: Text(f == 0 ? 'G' : '$f', style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w700))),
        for (final u in units.where((u) => ((u['floor'] as num?)?.toInt() ?? 0) == f)) Expanded(child: Padding(padding: const EdgeInsets.all(2), child: InkWell(onTap: () => _tap(c, u), child: Container(height: 34, alignment: Alignment.center, decoration: BoxDecoration(color: col('${u['status']}'), borderRadius: BorderRadius.circular(5)),
          child: Text('${u['label']}'.replaceFirst(RegExp(r'^Shop ', caseSensitive: false), 'S-'), maxLines: 1, overflow: TextOverflow.clip, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 11))))))]))])),
      const SizedBox(height: 8), Text(L.t('Building view'), textAlign: TextAlign.center)]);
  }));
}


/* ======================================================================== call → follow-up form comes back by itself; WhatsApp kit */
/// Opens the phone dialer and waits until the person comes back to the app (call over). Returns roughly how long it took, in seconds.
Future<int> callAndWait(String phone) async {
  final t0 = DateTime.now(); final back = Completer<void>(); var left = false;
  final lis = AppLifecycleListener(onHide: () => left = true, onPause: () => left = true, onResume: () { if (left && !back.isCompleted) back.complete(); });
  await callNo(phone);
  // if the dialer did not open at all, do not wait
  unawaited(Future.delayed(const Duration(seconds: 5), () { if (!left && !back.isCompleted) back.complete(); }));
  await back.future.timeout(const Duration(hours: 3), onTimeout: () {});
  lis.dispose(); return DateTime.now().difference(t0).inSeconds;
}

/// Call the customer; when the call is over the follow-up form opens by itself (with a WhatsApp button for brochure etc.).
Future<bool?> callAndFollowUp(BuildContext c, Map l) async {
  final sec = await callAndWait('${l['phone']}'); if (!c.mounted) return null;
  return afterCallSheet(c, l, sec);
}

Future<bool?> afterCallSheet(BuildContext context, Map l, int sec) {
  String? o; DateTime next = DateTime.now().add(const Duration(days: 1)); DateTime? visit; final rem = TextEditingController(); String? err; var busy = false;
  const outs = {'connected': '💬 Talked', 'interested': '✅ Interested', 'callback': '⏰ Call back', 'not_reachable': '📵 Not reachable', 'not_interested': '✖ Not interested', 'wrong_number': '☒ Wrong number'};
  final mins = sec >= 60 ? '${sec ~/ 60} min ${sec % 60} s' : '$sec s';
  return showModalBottomSheet<bool>(context: context, isScrollControlled: true, isDismissible: false, builder: (s) => StatefulBuilder(builder: (s, set) {
    final talked = o == 'connected' || o == 'interested' || o == 'callback';
    return SafeArea(child: Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 16), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Avatar(name: '${l['name']}', size: 44), const SizedBox(width: 10), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${l['name']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), Text('${L.t('Call over')} · $mins${l['project'] != null ? ' · ${l['project']}' : ''}', style: TextStyle(color: Theme.of(s).colorScheme.onSurfaceVariant, fontSize: 12.5))])),
        SizedBox(width: 44, height: 44, child: IconButton.filled(tooltip: 'WhatsApp', style: IconButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () => waShareSheet(s, l), icon: waIcon()))]),
      const SizedBox(height: 12), Text(L.t('How did the call go?'), style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(height: 6),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final e in outs.entries) ChoiceChip(label: Text(L.t(e.value)), selected: o == e.key, onSelected: (_) => set(() { o = e.key; err = null; }))]),
      if (o == 'interested') ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.location_on_outlined), title: Text(L.t('Site visit (optional)')), subtitle: Text(visit == null ? L.t('Tap to fix date & time') : DateFormat('d MMM yyyy, hh:mm a').format(visit!)),
        trailing: visit == null ? null : IconButton(icon: const Icon(Icons.close), onPressed: () => set(() => visit = null)), onTap: () async { final d = await pickDateTime(s, initial: DateTime.now().add(const Duration(days: 2))); if (d != null) set(() => visit = d); }),
      if (talked && visit == null) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(L.t('Next Followup Date')), subtitle: Text(DateFormat('d MMM yyyy, hh:mm a').format(next)), onTap: () async { final d = await pickDateTime(s, initial: next); if (d != null) set(() => next = d); }),
      if (o != null) TextField(controller: rem, maxLines: 2, decoration: InputDecoration(labelText: talked ? '${L.t('Remark')} *' : L.t('Remark'), hintText: L.t('What did the customer say?'), errorText: err, suffixIcon: MicButton(controller: rem))),
      const SizedBox(height: 14),
      Row(children: [TextButton(onPressed: busy ? null : () => Navigator.pop(s, false), child: Text(L.t('Later'))), const SizedBox(width: 8), Expanded(child: FilledButton(onPressed: busy || o == null ? null : () async {
        if (talked && rem.text.trim().isEmpty) { set(() => err = L.t('Write what the customer said')); return; }
        set(() => busy = true);
        try { await Api.I.post('/crm/leads/${l['id']}/call', {'outcome': o, 'duration_sec': sec, if (rem.text.trim().isNotEmpty) 'note': rem.text.trim(), if (visit != null) 'visit_at': visit!.toUtc().toIso8601String(), if (talked && visit == null) 'next_followup_at': next.toUtc().toIso8601String()});
          if (s.mounted) { Navigator.pop(s, true); toast(context, L.t('Follow-up saved – reminder set')); } }
        catch (e) { set(() { busy = false; err = e.toString(); }); } }, child: Text(L.t('Save'))))]),
    ]))));
  }));
}

/// Tick what to send (brochure, layout, location, links set by admin) → WhatsApp opens the customer's chat with the message ready.
Future<void> waKitSheet(BuildContext context, Map l) async {
  Map k; try { k = Map.from(await Api.I.get('/crm/leads/${l['id']}/wa-kit')); } catch (e) { if (context.mounted) toast(context, e.toString(), error: true); return; }
  if (!context.mounted) return;
  final items = [for (final x in (k['items'] as List)) Map<String, dynamic>.from(x)]; final msg = TextEditingController(text: '${k['message']}');
  String text() => [msg.text.trim(), for (final x in items) if (x['checked'] == true) '${x['text']}'].where((x) => x.isNotEmpty).join('\n\n');
  await showModalBottomSheet(context: context, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => SafeArea(child: Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 16), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Row(children: [waIcon(color: const Color(0xFF25D366), size: 26), const SizedBox(width: 8), Expanded(child: Text('${L.t('Send on WhatsApp')} · ${l['name']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)))]),
    const SizedBox(height: 10),
    TextField(controller: msg, minLines: 3, maxLines: 6, decoration: InputDecoration(labelText: L.t('Message'))),
    const SizedBox(height: 8),
    if (items.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(L.t('No brochure or links set for this project yet – admin can add them in Sales CRM → WhatsApp kit.'), style: TextStyle(color: Theme.of(s).colorScheme.onSurfaceVariant))),
    for (final x in items) CheckboxListTile(contentPadding: EdgeInsets.zero, dense: true, value: x['checked'] == true, onChanged: (v) => set(() => x['checked'] = v), title: Text('${x['label']}', style: const TextStyle(fontWeight: FontWeight.w700))),
    const SizedBox(height: 10),
    Row(children: [OutlinedButton.icon(onPressed: () async { await Clipboard.setData(ClipboardData(text: text())); if (s.mounted) toast(s, L.t('Copied')); }, icon: const Icon(Icons.copy, size: 18), label: Text(L.t('Copy'))), const SizedBox(width: 8),
      Expanded(child: FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () async {
        await waNo('${k['phone'] ?? l['phone']}', text());
        try { await Api.I.post('/crm/leads/${l['id']}/note', {'text': 'WhatsApp sent: ${[for (final x in items) if (x['checked'] == true) x['label']].join(', ')}'}); } catch (_) {}
        if (s.mounted) Navigator.pop(s); }, icon: waIcon(size: 20), label: Text(L.t('Send'))))]),
  ]))))));
}


/* ======================================================================== buyers' pending payments: call, remark, next date */
class DuesPage extends StatefulWidget { const DuesPage({super.key}); @override State<DuesPage> createState() => _DuesPageState(); }
class _DuesPageState extends State<DuesPage> {
  int k = 0; String f = '';
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Payment dues & follow-up'))),
    body: Loader<List>(key: ValueKey(k), load: () async => List.from(await Api.I.get('/crm/dues')), builder: (c, all, reload) {
      final now = DateTime.now(); final endToday = DateTime(now.year, now.month, now.day, 23, 59);
      bool due(dynamic r) { final t = DateTime.tryParse('${r['pay_followup_at'] ?? ''}'); return t != null && t.toLocal().isBefore(endToday); }
      final rows = all.where((r) => f == '' || (f == 'today' && due(r)) || (f == 'multi' && (r['units_of_buyer'] ?? 1) > 1)).toList();
      final total = rows.fold<num>(0, (a, r) => a + (num.tryParse('${r['balance']}') ?? 0));
      return RefreshIndicator(onRefresh: () async => setState(() => k++), child: ListView(padding: const EdgeInsets.fromLTRB(14, 8, 14, 30), children: [
        Wrap(spacing: 6, children: [for (final e in {'': 'All', 'today': '${L.t('Follow-up due')} (${all.where(due).length})', 'multi': L.t('2+ units')}.entries) ChoiceChip(label: Text(e.value), selected: f == e.key, onSelected: (_) => setState(() => f = e.key))]),
        Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text('${rows.length} · ${L.t('Balance')} ${crs(total)}', style: const TextStyle(fontWeight: FontWeight.w800))),
        if (rows.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Center(child: Text(L.t('Nothing here')))),
        for (final r in rows) Card(margin: const EdgeInsets.only(bottom: 10), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Avatar(name: '${r['buyer_name']}', size: 40), const SizedBox(width: 10), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [Flexible(child: Text('${r['buyer_name']}', overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5))), if ((r['units_of_buyer'] ?? 1) > 1) Container(margin: const EdgeInsets.only(left: 6), padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2), decoration: BoxDecoration(color: Brand.blue.withValues(alpha: .14), borderRadius: BorderRadius.circular(8)), child: Text('${r['units_of_buyer']} ${L.t('units')}', style: TextStyle(fontSize: 11, color: Brand.blue, fontWeight: FontWeight.w800)))]),
            Text('${r['project']} · ${r['unit']}', style: TextStyle(fontSize: 12.5, color: Theme.of(c).colorScheme.onSurfaceVariant))])),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [Text(crs(r['balance']), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Color(0xFFC2541F))), if ((r['late_days'] ?? 0) > 0) Text('${r['late_days']} ${L.t('days late')}', style: TextStyle(fontSize: 11, color: Brand.err))])]),
          if (r['last_note'] != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('💬 ${r['last_note']}', maxLines: 3, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13))),
          if (r['pay_followup_at'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('⏰ ${L.t('Next')}: ${DateFormat('d MMM, hh:mm a').format(DateTime.parse('${r['pay_followup_at']}').toLocal())}', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: due(r) ? Brand.err : null))),
          const SizedBox(height: 8),
          Row(children: [
            SizedBox(width: 40, height: 40, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF25D366)), onPressed: () => waNo('${r['phone']}', 'Namaste ${'${r['buyer_name']}'.split(' ').first} ji, Shree Deshik Infra – ${r['project']} unit ${r['unit']}: ₹${NumberFormat.decimalPattern('en_IN').format((num.tryParse('${r['balance']}') ?? 0).round())} pending hai. Kripya jaldi payment karein. Dhanyavaad.'), icon: waIcon(size: 20))),
            const SizedBox(width: 6),
            SizedBox(width: 40, height: 40, child: IconButton.filled(style: IconButton.styleFrom(backgroundColor: const Color(0xFF1D5FE8)), onPressed: () async { final sec = await callAndWait('${r['phone']}'); if (c.mounted && await payFollowUpSheet(c, r, sec: sec) == true) setState(() => k++); }, icon: const Icon(Icons.call, color: Colors.white, size: 20))),
            const Spacer(),
            FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.orange, minimumSize: const Size(0, 44)), onPressed: () async { if (await payFollowUpSheet(c, r) == true) setState(() => k++); }, icon: const Icon(Icons.edit_note, size: 18), label: Text(L.t('Follow-up')))]),
        ])))]));
    }));
}

/// What the buyer said about the payment + when to call next.
Future<bool?> payFollowUpSheet(BuildContext context, Map r, {int? sec}) {
  final note = TextEditingController(); DateTime next = DateTime.now().add(const Duration(days: 3)); next = DateTime(next.year, next.month, next.day, 11); String? err; var busy = false;
  return showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => SafeArea(child: Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 16), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text('${r['buyer_name']} · ${r['unit']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
    Text('${L.t('Balance')} ${crs(r['balance'])}${sec != null ? ' · ${L.t('Call over')} ${sec ~/ 60} min' : ''}', style: TextStyle(color: Theme.of(s).colorScheme.onSurfaceVariant)),
    const SizedBox(height: 10),
    Wrap(spacing: 6, runSpacing: 6, children: [for (final t in ['Will pay this week', 'Loan in process', 'Documents pending', 'Not reachable', 'Asked to call later']) ActionChip(label: Text(L.t(t)), onPressed: () => set(() => note.text = note.text.isEmpty ? L.t(t) : '${note.text}, ${L.t(t)}'))]),
    const SizedBox(height: 8),
    TextField(controller: note, maxLines: 3, decoration: InputDecoration(labelText: '${L.t('What did the buyer say?')} *', errorText: err, suffixIcon: MicButton(controller: note))),
    ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.event), title: Text(L.t('Next Followup Date')), subtitle: Text(DateFormat('d MMM yyyy, hh:mm a').format(next)), onTap: () async { final d = await pickDateTime(s, initial: next); if (d != null) set(() => next = d); }),
    FilledButton(onPressed: busy ? null : () async {
      if (note.text.trim().isEmpty) { set(() => err = L.t('Write what the customer said')); return; }
      set(() => busy = true);
      try { await Api.I.post('/crm/bookings/${r['id']}/followup', {'note': note.text.trim(), 'next_at': next.toUtc().toIso8601String()}); if (s.mounted) { Navigator.pop(s, true); toast(context, L.t('Follow-up saved – reminder set')); } }
      catch (e) { set(() { busy = false; err = e.toString(); }); } }, child: Text(L.t('Save'))),
  ])))));
}


/// Lead score 0–99 from stage, activity and how complete the details are (shown on the lead card).
int leadScore(Map l) {
  const base = {'new': 30, 'cold': 20, 'warm': 50, 'in_followup': 45, 'very_interested': 70, 'ready_to_visit': 75, 'visit_done': 80, 'negotiation': 85, 'booked': 99, 'lost': 5};
  var s = base['${l['status']}'] ?? 40;
  s += ((l['visits'] as List?)?.length ?? 0) * 5; if (l['budget'] != null) s += 4; if (l['project'] != null) s += 3; if (l['next_followup_at'] != null) s += 3;
  return s.clamp(1, 99);
}
String? projArt(String name) { final n = name.toLowerCase(); if (n.contains('ayodhya')) return 'assets/projects/ayodhya_gate.jpg'; if (n.contains('divine')) return 'assets/projects/divine_render.jpg'; if (n.contains('industrial') || n.contains('ananta')) return 'assets/projects/industrial_gate.jpg'; return null; }

const _parts = [['brochure', Icons.picture_as_pdf, 'Brochure', 'PDF / E-Brochure', Color(0xFFE53935)], ['location', Icons.location_on, 'Location', 'Google Map', Color(0xFF34A853)], ['inventory', Icons.layers, 'Inventory', 'Available Units', Color(0xFFF5B301)],
  ['details', Icons.apartment, 'Project Details', 'Area, Plan, Amenities', Color(0xFF90A4AE)], ['price', Icons.currency_rupee, 'Price & Payment', 'Cost, plans', Color(0xFFF5B301)], ['floorplan', Icons.map_outlined, 'Floor Plan', 'Layout & Area', Color(0xFF90A4AE)],
  ['photos', Icons.photo_library_outlined, 'Photos & Videos', 'Site / Progress', Color(0xFF42A5F5)], ['tour', Icons.threesixty, 'Virtual Tour', 'Walkthrough', Color(0xFF90A4AE)], ['rera', Icons.folder_outlined, 'RERA & Documents', 'RERA, NOC etc.', Color(0xFFF5B301)]];
const _templates = {'single': 'Project details', 'multi': 'Multiple projects (comparison)', 'short': 'Short intro'};

/// "Share Project Details on WhatsApp": pick one or more projects, tick what to send, send combined or one message per project.
class ShareProjectsPanel extends StatefulWidget { final Map lead; final bool initiallyOpen; const ShareProjectsPanel({super.key, required this.lead, this.initiallyOpen = true}); @override State<ShareProjectsPanel> createState() => _ShareS(); }
class _ShareS extends State<ShareProjectsPanel> {
  Map? data; Object? err; final sel = <int>{}; final parts = <String>{'brochure', 'location', 'inventory', 'details', 'price', 'floorplan', 'photos'}; String tpl = 'single'; bool combined = true; late bool openP = widget.initiallyOpen; bool busy = false;
  @override void initState() { super.initState(); _load(); }
  Future<void> _load() async { try { final d = Map.from(await Api.I.get('/crm/leads/${widget.lead['id']}/wa-share')); final lp = d['lead_project_id']; if (lp != null) sel.add(lp as int); else if ((d['projects'] as List).isNotEmpty) sel.add((d['projects'] as List).first['id'] as int); if (mounted) setState(() { data = d; tpl = sel.length > 1 ? 'multi' : 'single'; }); } catch (e) { if (mounted) setState(() => err = e); } }
  List<Map> get chosen => [for (final p in (data?['projects'] as List? ?? [])) if (sel.contains(p['id'])) Map.from(p)];
  bool has(String k) => chosen.any((p) => p['parts'][k] != null);
  String head() { final n = data?['first_name'] ?? ''; final a = data?['agent'] ?? ''; final names = chosen.map((p) => p['name']).join(', ');
    if (tpl == 'short') return 'Namaste $n ji 🙏 – $a, Shree Deshik Infra. $names ki details:';
    if (tpl == 'multi' || chosen.length > 1) return 'Namaste $n ji 🙏\nMain $a, Shree Deshik Infra se. Aapke liye hamare ${chosen.length} projects ki jaankari – compare karke bataiye kaunsa pasand aaya:';
    return 'Namaste $n ji 🙏\nMain $a, Shree Deshik Infra se. Aapne $names ke baare mein poocha tha – details neeche hain:'; }
  String body(Map p) => ['*${p['name']}*${p['type'] != null ? ' (${p['type']})' : ''}', for (final x in _parts) if (parts.contains(x[0]) && p['parts'][x[0]] != null) '${p['parts'][x[0]]}', if (p['note'] != null) '${p['note']}'].join('\n');
  List<String> messages() => combined ? ['${head()}\n\n${chosen.map(body).join('\n\n')}\n\nKoi sawaal ho to isi number par message / call karein. 🙏'] : [for (final (i, p) in chosen.indexed) '${i == 0 ? '${head()}\n\n' : ''}${body(p)}'];
  Future<void> send(BuildContext c) async {
    if (chosen.isEmpty) { toast(c, L.t('Select at least one project'), error: true); return; }
    setState(() => busy = true); final ms = messages(); final phone = '${data!['phone']}';
    for (final (i, m) in ms.indexed) { if (i > 0) { if (!c.mounted) break; final go = await showDialog<bool>(context: c, builder: (s) => AlertDialog(content: Text('${L.t('Send next project')}: ${chosen[i]['name']}?'), actions: [TextButton(onPressed: () => Navigator.pop(s, false), child: Text(L.t('Stop'))), FilledButton(onPressed: () => Navigator.pop(s, true), child: Text(L.t('Send')))])); if (go != true) break; } await waNo(phone, m); }
    try { await Api.I.post('/crm/leads/${widget.lead['id']}/note', {'text': 'WhatsApp shared: ${chosen.map((p) => p['name']).join(', ')} (${[for (final x in _parts) if (parts.contains(x[0])) x[2]].join(', ')})'}); } catch (_) {}
    if (mounted) setState(() => busy = false);
  }
  @override Widget build(BuildContext c) {
    final muted = Theme.of(c).colorScheme.onSurfaceVariant; const green = Color(0xFF25D366); final ps = List<Map>.from(data?['projects'] ?? []);
    return Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), border: Border.all(color: const Color(0xFFF5B301).withValues(alpha: .6)), gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [green.withValues(alpha: .12), Theme.of(c).cardColor])),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        InkWell(onTap: () => setState(() => openP = !openP), child: Padding(padding: const EdgeInsets.fromLTRB(12, 12, 8, 10), child: Row(children: [Container(width: 44, height: 44, decoration: const BoxDecoration(color: green, shape: BoxShape.circle), child: Center(child: waIcon(size: 26))), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Share Project Details on WhatsApp'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900)), Text(L.t('Send one or multiple projects to this client with all details'), style: TextStyle(fontSize: 12, color: muted))])),
          Icon(openP ? Icons.keyboard_arrow_up : Icons.keyboard_arrow_down)]))),
        if (openP) Padding(padding: const EdgeInsets.fromLTRB(12, 0, 12, 12), child: err != null ? Text('$err', style: TextStyle(color: Brand.err)) : data == null ? const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())) : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _step(1, L.t('Select Project(s) to Share'), trailing: Text('${sel.length}/${ps.length}', style: TextStyle(color: muted, fontWeight: FontWeight.w700))),
          SizedBox(height: 150, child: ListView(scrollDirection: Axis.horizontal, children: [for (final p in ps) _projCard(c, p)])),
          const SizedBox(height: 10), _step(2, L.t('Select Information to Send')),
          GridView.count(crossAxisCount: MediaQuery.of(c).size.width > 600 ? 3 : 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 6, crossAxisSpacing: 6, childAspectRatio: MediaQuery.of(c).size.width > 600 ? 3.4 : 2.7, children: [for (final x in _parts) _partTile(c, x)]),
          const SizedBox(height: 10), _step(3, L.t('Message Template')),
          Row(children: [Expanded(child: DropdownButtonFormField<String>(value: tpl, isExpanded: true, decoration: const InputDecoration(isDense: true, prefixIcon: Icon(Icons.description_outlined)), items: [for (final e in _templates.entries) DropdownMenuItem(value: e.key, child: Text(L.t(e.value), overflow: TextOverflow.ellipsis))], onChanged: (v) => setState(() => tpl = v ?? 'single'))),
            const SizedBox(width: 8), OutlinedButton.icon(onPressed: () => showDialog(context: c, builder: (s) => AlertDialog(title: Text(L.t('Preview')), content: SingleChildScrollView(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final m in messages()) Container(margin: const EdgeInsets.only(bottom: 8), padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: const Color(0xFFDCF8C6), borderRadius: BorderRadius.circular(10)), child: Text(m, style: const TextStyle(color: Colors.black87, fontSize: 13)))])), actions: [TextButton(onPressed: () => Navigator.pop(s), child: Text(L.t('Close')))])), icon: const Icon(Icons.visibility_outlined, size: 18), label: Text(L.t('Preview')))]),
          const SizedBox(height: 8),
          Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 4, children: [
            Row(mainAxisSize: MainAxisSize.min, children: [Checkbox(value: parts.length == _parts.length, onChanged: (v) => setState(() { if (v == true) { parts.addAll(_parts.map((x) => x[0] as String)); } else { parts.clear(); } })), Text(L.t('Select All'))]),
            Row(mainAxisSize: MainAxisSize.min, children: [Radio<bool>(value: true, groupValue: combined, onChanged: (v) => setState(() => combined = true)), Text(L.t('Single message'), style: const TextStyle(fontSize: 12.5))]),
            Row(mainAxisSize: MainAxisSize.min, children: [Radio<bool>(value: false, groupValue: combined, onChanged: (v) => setState(() => combined = false)), Text(L.t('One per project'), style: const TextStyle(fontSize: 12.5))])]),
          const SizedBox(height: 4),
          FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: const Color(0xFF16A34A), padding: const EdgeInsets.symmetric(vertical: 14), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(30))), onPressed: busy || sel.isEmpty ? null : () => send(c), icon: waIcon(size: 22), label: Text('${L.t('Send on WhatsApp')}${sel.length > 1 ? ' (${sel.length})' : ''}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
        ])),
      ]));
  }
  Widget _step(int n, String t, {Widget? trailing}) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Row(children: [Container(width: 24, height: 24, decoration: const BoxDecoration(color: Color(0xFFF5B301), shape: BoxShape.circle), child: Center(child: Text('$n', style: const TextStyle(color: Colors.black, fontWeight: FontWeight.w900, fontSize: 13)))), const SizedBox(width: 8), Expanded(child: Text(t, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5))), if (trailing != null) trailing]));
  Widget _projCard(BuildContext c, Map p) {
    final on = sel.contains(p['id']); final art = projArt('${p['name']}');
    final img = p['cover_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['cover_file_id']}')) as ImageProvider : (art != null ? AssetImage(art) : null);
    return GestureDetector(onTap: () => setState(() { on ? sel.remove(p['id']) : sel.add(p['id'] as int); if (sel.length > 1 && tpl == 'single') tpl = 'multi'; if (sel.length <= 1 && tpl == 'multi') tpl = 'single'; }),
      child: Container(width: 150, margin: const EdgeInsets.only(right: 8), clipBehavior: Clip.antiAlias, decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: on ? const Color(0xFFF5B301) : Colors.grey.withValues(alpha: .35), width: on ? 2.5 : 1), color: Theme.of(c).cardColor),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Stack(children: [Container(height: 82, width: double.infinity, decoration: BoxDecoration(color: Brand.blue.withValues(alpha: .25), image: img == null ? null : DecorationImage(image: img, fit: BoxFit.cover)), child: img == null ? const Icon(Icons.apartment, size: 36, color: Colors.white70) : null),
            Positioned(right: 6, top: 6, child: Container(width: 24, height: 24, decoration: BoxDecoration(color: on ? const Color(0xFF16A34A) : Colors.black45, borderRadius: BorderRadius.circular(6), border: Border.all(color: Colors.white, width: 1.5)), child: on ? const Icon(Icons.check, size: 18, color: Colors.white) : null))]),
          Padding(padding: const EdgeInsets.fromLTRB(8, 5, 6, 0), child: Text('${p['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5))),
          Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Text((p['total'] ?? 0) > 0 ? '${p['available']}/${p['total']} ${L.t('available')}' : '${p['type'] ?? ''}', maxLines: 1, style: TextStyle(fontSize: 11.5, color: Theme.of(c).colorScheme.onSurfaceVariant))),
        ])));
  }
  Widget _partTile(BuildContext c, List x) {
    final k = x[0] as String; final ok = has(k); final on = parts.contains(k) && ok;
    return Opacity(opacity: ok ? 1 : .45, child: InkWell(borderRadius: BorderRadius.circular(10), onTap: ok ? () => setState(() => parts.contains(k) ? parts.remove(k) : parts.add(k)) : () => toast(c, L.t('Not added for the selected project yet – admin can add it in WhatsApp kit')),
      child: Container(padding: const EdgeInsets.symmetric(horizontal: 8), decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: on ? const Color(0xFF16A34A) : Colors.grey.withValues(alpha: .35)), color: on ? const Color(0xFF16A34A).withValues(alpha: .08) : null),
        child: Row(children: [Icon(x[1] as IconData, color: x[4] as Color, size: 24), const SizedBox(width: 6), Expanded(child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(x[2] as String), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)), Text(L.t(x[3] as String), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: Theme.of(c).colorScheme.onSurfaceVariant))])),
          Icon(on ? Icons.check_box : Icons.check_box_outline_blank, size: 20, color: on ? const Color(0xFF16A34A) : Colors.grey)]))));
  }
}

/// Bottom sheet version (WhatsApp button on lists / after a call).
Future<void> waShareSheet(BuildContext c, Map l) => showModalBottomSheet(context: c, isScrollControlled: true, builder: (s) => DraggableScrollableSheet(expand: false, initialChildSize: .9, builder: (s, sc) => ListView(controller: sc, padding: const EdgeInsets.all(10), children: [ShareProjectsPanel(lead: l)])));
