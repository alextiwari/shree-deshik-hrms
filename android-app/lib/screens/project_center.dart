import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import 'common.dart';
import 'sales.dart';

/// Project Command Center on the phone: header, inventory counts, money, units with Jantri value, live cost sheet,
/// payment plans, amenities and documents. Editing stays on the website; everything here is the same live data.
class ProjectCenterPage extends StatefulWidget {
  final int id;
  const ProjectCenterPage({super.key, required this.id});
  @override
  State<ProjectCenterPage> createState() => _PCS();
}

const _types = {'row_house': 'Row house / villa', 'apartment': 'Apartment / tower', 'mixed': 'Residential + commercial', 'commercial': 'Commercial / shops', 'industrial': 'Industrial park', 'plot': 'Plots', 'farm_land': 'Farm land'};
const _stColor = {'available': kGreen, 'hold': kOrange, 'booked': kRed, 'sold': kBlue, 'blocked': kMuted};

class _PCS extends State<ProjectCenterPage> {
  Map? d;
  List units = [];
  String? err;
  String unitFilter = '';

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final r = await Api.I.get('/projects-hub/${widget.id}');
      List u = [];
      try {
        u = List.from(await Api.I.get('/projects-hub/${widget.id}/units'));
      } catch (_) {}
      if (mounted) setState(() { d = Map.from(r); units = u; err = null; });
    } catch (e) {
      if (mounted) setState(() => err = e.toString());
    }
  }

  String cr(dynamic v) {
    final x = num.tryParse('${v ?? 0}') ?? 0;
    if (x >= 10000000) return '₹${(x / 10000000).toStringAsFixed(2)} Cr';
    if (x >= 100000) return '₹${(x / 100000).toStringAsFixed(2)} L';
    return inr(x);
  }

  Widget tile(String label, String value, Color color, IconData icon) => Expanded(
      child: Container(
          margin: const EdgeInsets.all(4),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(14), border: Border.all(color: kLine)),
          child: Row(children: [
            Container(width: 34, height: 34, decoration: BoxDecoration(color: color.withValues(alpha: .15), borderRadius: BorderRadius.circular(10)), child: Icon(icon, color: color, size: 19)),
            const SizedBox(width: 8),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              FittedBox(fit: BoxFit.scaleDown, child: Text(value, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
              Text(L.t(label), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: kMuted)),
            ])),
          ])));

  Widget card(String title, List<Widget> children) => Container(
      margin: const EdgeInsets.fromLTRB(12, 6, 12, 6),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(16), border: Border.all(color: kLine)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(title), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)), const SizedBox(height: 8), ...children]));

  @override
  Widget build(BuildContext c) {
    if (err != null) return Theme(data: salesTheme(c), child: Scaffold(appBar: AppBar(), body: Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(err!, textAlign: TextAlign.center)))));
    if (d == null) return Theme(data: salesTheme(c), child: const Scaffold(body: Center(child: CircularProgressIndicator())));
    final p = Map.from(d!['project']);
    final k = Map.from(d!['kpis']);
    final prof = Map.from(p['profile'] ?? {});
    final about = Map.from(prof['about'] ?? {});
    final cover = p['cover_file_id'];
    return Theme(
        data: salesTheme(c),
        child: DefaultTabController(
            length: 6,
            child: Scaffold(
                body: NestedScrollView(
                    headerSliverBuilder: (c, _) => [
                          SliverAppBar(
                              pinned: true,
                              expandedHeight: 200,
                              title: Text('${p['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
                              flexibleSpace: FlexibleSpaceBar(
                                  background: Stack(fit: StackFit.expand, children: [
                                cover != null ? Image.network(Api.I.fileUrl('$cover'), fit: BoxFit.cover, errorBuilder: (_, __, ___) => Container(color: kCard2)) : Container(decoration: const BoxDecoration(gradient: LinearGradient(colors: [kNavy, kCard2]))),
                                Container(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.transparent, Colors.black.withValues(alpha: .75)]))),
                                Positioned(
                                    left: 16,
                                    right: 16,
                                    bottom: 56,
                                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                      Wrap(spacing: 6, runSpacing: 4, children: [
                                        _chip('${p['code'] ?? ''}', kGold),
                                        _chip(L.t(_types['${p['crm_type']}'] ?? 'Project'), kBlue),
                                        if (p['is_jv'] == true) _chip('JV', kOrange),
                                        if (p['rera_no'] != null) _chip('RERA ${p['rera_no']}', kGreen),
                                      ]),
                                      const SizedBox(height: 6),
                                      if (p['location'] != null || p['latitude'] != null)
                                        InkWell(onTap: () => openProjectMap(p), child: Row(children: [const Icon(Icons.location_on, size: 15, color: kGold), Flexible(child: Text(' ${p['location'] ?? L.t('Location')}', style: const TextStyle(color: Colors.white70))), const SizedBox(width: 6), const Icon(Icons.map_outlined, size: 18, color: Color(0xFFEA4335))])),
                                    ])),
                              ])),
                              bottom: TabBar(isScrollable: true, indicatorColor: kGold, labelColor: kGold, unselectedLabelColor: Colors.white70, tabs: [
                                Tab(text: L.t('Overview')), Tab(text: L.t('Units')), Tab(text: L.t('Cost sheet')), Tab(text: L.t('Payment plans')), Tab(text: L.t('Amenities')), Tab(text: L.t('Documents')),
                              ])),
                        ],
                    body: TabBarView(children: [
                      RefreshIndicator(onRefresh: load, child: ListView(padding: const EdgeInsets.only(top: 8, bottom: 30), children: [
                        Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Row(children: [tile('Total units', '${k['total']}', kBlue, Icons.home_outlined), tile('Available', '${k['available']}', kGreen, Icons.check_circle_outline)])),
                        Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Row(children: [tile('Booked', '${k['booked']}', kOrange, Icons.event_available), tile('Sold', '${k['sold']}', kRed, Icons.handshake_outlined)])),
                        card('Money', [
                          _kv('Agreement value (Jantri)', cr(k['agreement_value'])),
                          if (k['booking_value'] != null) _kv('Booking value', cr(k['booking_value'])),
                          if (k['received'] != null) _kv('Collection', cr(k['received'])),
                          if (k['outstanding'] != null) _kv('Outstanding', cr(k['outstanding'])),
                          _kv('Construction', '${k['progress'] ?? 0}%'),
                        ]),
                        if ((about['intro'] ?? '').toString().isNotEmpty || (about['highlights'] as List? ?? []).isNotEmpty)
                          card('About', [
                            if ((about['intro'] ?? '').toString().isNotEmpty) Text('${about['intro']}', style: const TextStyle(height: 1.4)),
                            for (final h in (about['highlights'] as List? ?? [])) Padding(padding: const EdgeInsets.only(top: 4), child: Row(children: [const Icon(Icons.check, size: 15, color: kGreen), const SizedBox(width: 6), Expanded(child: Text('$h'))])),
                          ]),
                        if (prof['developer'] is Map && (prof['developer']['name'] ?? '').toString().isNotEmpty) card('Project by', [Text('${prof['developer']['name']}', style: const TextStyle(fontWeight: FontWeight.w700)), if (prof['developer']['phone'] != null) Text('${prof['developer']['phone']}', style: const TextStyle(color: kMuted))]),
                        Padding(padding: const EdgeInsets.all(16), child: Text(L.t('To change project details, use the website → Projects.'), textAlign: TextAlign.center, style: const TextStyle(color: kMuted, fontSize: 12))),
                      ])),
                      _units(),
                      _CostSheet(pid: widget.id, units: units),
                      ListView(padding: const EdgeInsets.only(top: 8, bottom: 30), children: [
                        for (final pl in (d!['plans'] as List? ?? []))
                          card('${pl['name']}', [for (final s in (pl['stages'] as List? ?? [])) _kv('${s['name']}', '${s['pct']}%')]),
                        if ((d!['plans'] as List? ?? []).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No payment plan yet'), textAlign: TextAlign.center)),
                      ]),
                      ListView(padding: const EdgeInsets.all(12), children: [
                        Wrap(spacing: 8, runSpacing: 8, children: [
                          for (final a in (p['sale_info']?['amenities'] as List? ?? []))
                            if (a is String || a['published'] != false)
                              Chip(avatar: const Icon(Icons.auto_awesome, size: 16, color: kGold), label: Text(a is String ? a : '${a['name']}'), backgroundColor: kCard),
                        ]),
                      ]),
                      ListView(padding: const EdgeInsets.only(top: 8, bottom: 30), children: [
                        for (final doc in (d!['docs'] as List? ?? []))
                          if (doc['published'] == true)
                            ListTile(
                                leading: Icon(doc['mime_type'] == 'application/pdf' ? Icons.picture_as_pdf : (doc['mime_type'] ?? '').toString().startsWith('image/') ? Icons.image_outlined : Icons.link, color: kGold),
                                title: Text('${doc['title']}'),
                                subtitle: Text('${doc['category']}', style: const TextStyle(color: kMuted)),
                                onTap: () async {
                                  final url = doc['file_id'] != null ? Api.I.fileUrl('${doc['file_id']}') : '${doc['url']}';
                                  try { await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication); } catch (_) {}
                                }),
                        if ((d!['docs'] as List? ?? []).where((x) => x['published'] == true).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No documents yet'), textAlign: TextAlign.center)),
                      ]),
                    ])))));
  }

  Widget _units() {
    final list = units.where((u) => unitFilter.isEmpty || u['status'] == unitFilter).toList();
    return Column(children: [
      SizedBox(height: 48, child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6), children: [
        for (final e in {'': 'All', 'available': 'Available', 'hold': 'Hold', 'booked': 'Booked', 'sold': 'Sold'}.entries)
          Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(showCheckmark: false, label: Text(L.t(e.value)), selected: unitFilter == e.key, onSelected: (_) => setState(() => unitFilter = e.key))),
      ])),
      Expanded(child: list.isEmpty ? Center(child: Text(L.t('No units'))) : ListView.builder(itemCount: list.length, itemBuilder: (c, i) {
        final u = list[i];
        final ag = u['agreement'] is Map ? u['agreement'] : {};
        final col = _stColor['${u['status']}'] ?? kMuted;
        return ListTile(
            leading: Container(width: 46, height: 46, alignment: Alignment.center, decoration: BoxDecoration(color: col.withValues(alpha: .18), borderRadius: BorderRadius.circular(12), border: Border.all(color: col)), child: FittedBox(child: Padding(padding: const EdgeInsets.all(4), child: Text('${u['label']}', style: TextStyle(fontWeight: FontWeight.w800, color: col))))),
            title: Text('${u['config'] ?? u['category'] ?? ''}  ${ag['area'] != null ? '· ${ag['area']} sq ft' : ''}'),
            subtitle: Text('${L.t('${u['status']}')}${u['buyer_name'] != null ? ' · ${u['buyer_name']}' : ''}${u['owner_name'] != null ? ' · ${u['owner_name']}' : ''}', style: const TextStyle(color: kMuted)),
            trailing: ag['value'] != null ? Text(cr(ag['value']), style: const TextStyle(fontWeight: FontWeight.w700)) : null);
      })),
    ]);
  }
}

Widget _chip(String t, Color c) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: c.withValues(alpha: .2), borderRadius: BorderRadius.circular(20), border: Border.all(color: c.withValues(alpha: .6))), child: Text(t, style: TextStyle(color: c, fontSize: 11.5, fontWeight: FontWeight.w700)));
Widget _kv(String a, String b) => Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [Expanded(child: Text(L.t(a), style: const TextStyle(color: kMuted))), Text(b, style: const TextStyle(fontWeight: FontWeight.w700))]));

/// Live cost sheet from the server's charge engine (same as quotations / bookings).
class _CostSheet extends StatefulWidget {
  final int pid;
  final List units;
  const _CostSheet({required this.pid, required this.units});
  @override
  State<_CostSheet> createState() => _CSS();
}

class _CSS extends State<_CostSheet> {
  int? unit;
  bool opt = false;
  Map? r;
  String? err;
  final agr = TextEditingController();

  Future<void> run() async {
    if (unit == null) return;
    try {
      final body = <String, dynamic>{'unit_id': unit, 'with_optional': opt};
      final a = num.tryParse(agr.text.replaceAll(',', ''));
      if (a != null && a > 0) body['agreement'] = a;
      final x = await Api.I.post('/crm/projects/${widget.pid}/charges/preview', body);
      if (mounted) setState(() { r = Map.from(x); err = null; });
    } catch (e) {
      if (mounted) setState(() => err = e.toString());
    }
  }

  @override
  Widget build(BuildContext c) => ListView(padding: const EdgeInsets.all(14), children: [
        DropdownButtonFormField<int>(
            value: unit,
            decoration: InputDecoration(labelText: L.t('Unit')),
            items: [for (final u in widget.units) DropdownMenuItem(value: u['id'] as int, child: Text('${u['label']} · ${u['config'] ?? u['category'] ?? ''}'))],
            onChanged: (v) { setState(() => unit = v); run(); }),
        const SizedBox(height: 10),
        TextField(controller: agr, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: L.t('Agreement value (optional)')), onSubmitted: (_) => run()),
        SwitchListTile(value: opt, title: Text(L.t('Include optional')), onChanged: (v) { setState(() => opt = v); run(); }),
        if (err != null) Text(err!, style: const TextStyle(color: kRed)),
        if (r != null) ...[
          _kv('Agreement value', inr(r!['ctx']['agreement'])),
          for (final ch in (r!['charges'] as List? ?? [])) Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${ch['name']}'), Text('${ch['explain'] ?? ''}', style: const TextStyle(color: kMuted, fontSize: 11.5))])),
                Text(inr(ch['amount']), style: const TextStyle(fontWeight: FontWeight.w700)),
              ])),
          const Divider(color: kLine),
          Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: kGold.withValues(alpha: .15), borderRadius: BorderRadius.circular(12)), child: Row(children: [Expanded(child: Text(L.t('Total payable'), style: const TextStyle(fontWeight: FontWeight.w800))), Text(inr(r!['total']), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18, color: kGold))])),
        ],
        if (unit == null) Padding(padding: const EdgeInsets.all(20), child: Text(L.t('Choose a unit to see its full cost'), textAlign: TextAlign.center, style: const TextStyle(color: kMuted))),
      ]);
}
