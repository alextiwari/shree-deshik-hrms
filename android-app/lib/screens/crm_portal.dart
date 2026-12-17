import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';
import 'bookings.dart';
import 'loan_connect.dart';
import 'crm.dart';
import 'login.dart';

/// Apps for people outside the company who log in with their mobile number:
///  • Channel partner – submit customers, see their status, available units, bookings & commission.
///  • Customer (buyer) – own home: payments & receipts, schedule, documents, construction updates, requests.

Color _sch(String s) => switch (s) { 'paid' => Brand.ok, 'part' => Brand.warn, 'due' => Brand.orange, 'overdue' => Brand.err, _ => Colors.blueGrey };
String _schL(Map s) => switch ('${s['state']}') { 'paid' => L.t('Paid'), 'part' => L.t('Part paid'), 'due' => L.t('Due'), 'overdue' => '${L.t('Late')} ${s['late_days']} ${L.t('days')}', _ => L.t('Upcoming') };
Widget _pill(String t, Color c) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: c.withValues(alpha: .14), borderRadius: BorderRadius.circular(8)), child: Text(t, style: TextStyle(color: c, fontSize: 11, fontWeight: FontWeight.w800)));
Widget _stat(String label, String value, Color c, IconData ic) => Card(child: Padding(padding: const EdgeInsets.all(12), child: Row(children: [IconBox(ic, c, size: 38), const SizedBox(width: 10), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(value, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)), Text(L.t(label), style: const TextStyle(fontSize: 12))]))])));

/// Profile tab shared by both portals: language, change password, log out.
class PortalMe extends StatelessWidget {
  final String title; final String sub; const PortalMe({super.key, required this.title, required this.sub});
  Future<void> _password(BuildContext c) async {
    final cur = TextEditingController(), n1 = TextEditingController(), n2 = TextEditingController(); String? err;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Change password'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      PasswordField(controller: cur, label: L.t('Current password')), const SizedBox(height: 8), PasswordField(controller: n1, label: L.t('New password')), const SizedBox(height: 8), PasswordField(controller: n2, label: L.t('New password again')),
      if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Brand.err))), const SizedBox(height: 14),
      FilledButton(onPressed: () async { if (n1.text != n2.text) { set(() => err = L.t('The two new passwords are not the same')); return; }
        try { await Api.I.post('/auth/change-password', {'current_password': cur.text, 'new_password': n1.text}); if (s.mounted) Navigator.pop(s); if (c.mounted) toast(c, L.t('Password changed ✓')); } catch (e) { set(() => err = e.toString()); } }, child: Text(L.t('Save'))),
    ]))));
  }
  @override Widget build(BuildContext c) => ListView(padding: EdgeInsets.fromLTRB(16, MediaQuery.of(c).padding.top + 20, 16, 30), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Center(child: Avatar(name: title, size: 76, ring: Brand.orange)), const SizedBox(height: 10), Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), Text(sub, textAlign: TextAlign.center), const SizedBox(height: 18),
    Card(child: Column(children: [
      ListTile(leading: const Icon(Icons.translate), title: Text(L.t('Language')), trailing: Text(L.names[L.lang.value] ?? ''), onTap: () async { final l = await showModalBottomSheet<String>(context: c, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [for (final e in L.names.entries) ListTile(title: Text(e.value), onTap: () => Navigator.pop(s, e.key))]))); if (l != null) await L.set(l); }),
      ListTile(leading: const Icon(Icons.key_outlined), title: Text(L.t('Change password')), onTap: () => _password(c)),
      ListTile(leading: const Icon(Icons.call_outlined), title: Text(L.t('Call Shree Deshik Infra')), onTap: () => launchUrl(Uri.parse('https://sdihrms.com'), mode: LaunchMode.externalApplication)),
      ListTile(leading: const Icon(Icons.logout, color: Brand.err), title: Text(L.t('Log out'), style: const TextStyle(color: Brand.err)), onTap: () async { await Api.I.setToken(null); if (c.mounted) Navigator.of(c).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false); }),
    ])),
  ]))]);
}

Widget _notes(List notes) => notes.isEmpty ? const SizedBox.shrink() : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Section(L.t('Updates for you')), Card(child: Column(children: [for (final n in notes.take(6)) ListTile(dense: true, leading: const Icon(Icons.notifications_none, color: Brand.orange), title: Text('${n['title']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${n['body'] ?? ''}\n${dts(n['created_at'])}'))]))]);

/* ======================================================================== channel partner */
class PartnerApp extends StatefulWidget { const PartnerApp({super.key}); @override State<PartnerApp> createState() => _PartnerS(); }
class _PartnerS extends State<PartnerApp> {
  int i = 0, k = 0; Map? me;
  void _lang() { if (mounted) setState(() {}); }
  @override void initState() { super.initState(); L.lang.addListener(_lang); Api.I.get('/partner/me').then((m) { if (mounted) setState(() => me = Map.from(m)); }).catchError((_) {}); }
  @override void dispose() { L.lang.removeListener(_lang); super.dispose(); }
  Future<void> addCustomer(BuildContext c) async {
    final inv = Map.from(await Api.I.get('/partner/inventory')); if (!c.mounted) return;
    final name = TextEditingController(), phone = TextEditingController(), note = TextEditingController(); int? project; int? budget; String? err; bool busy = false;
    final ok = await showModalBottomSheet<bool>(context: c, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Submit a customer'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      TextField(controller: name, decoration: InputDecoration(labelText: '${L.t('Full Name')} *')), const SizedBox(height: 8),
      TextField(controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${L.t('Mobile Number')} *', prefixText: '+91 ')), const SizedBox(height: 8),
      DropdownButtonFormField<int>(value: project, decoration: InputDecoration(labelText: L.t('Project')), items: [for (final p in inv['projects']) DropdownMenuItem(value: p['id'] as int, child: Text('${p['name']}'))], onChanged: (v) => set(() => project = v)), const SizedBox(height: 8),
      Wrap(spacing: 6, children: [for (final e in {2000000: '20 Lacs', 3000000: '30 Lacs', 5000000: '50 Lacs', 7500000: '75 Lacs', 10000000: '1 Cr+'}.entries) ChoiceChip(label: Text(e.value), selected: budget == e.key, onSelected: (_) => set(() => budget = budget == e.key ? null : e.key))]),
      TextField(controller: note, decoration: InputDecoration(labelText: L.t('Remark'))),
      if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Brand.err))), const SizedBox(height: 14),
      FilledButton(onPressed: busy ? null : () async {
        if (name.text.trim().isEmpty || phone.text.replaceAll(RegExp(r'\D'), '').length < 10) { set(() => err = L.t('Name and 10 digit mobile needed')); return; }
        set(() => busy = true);
        try { await Api.I.post('/partner/leads', {'name': name.text.trim(), 'phone': phone.text.trim(), if (project != null) 'project_id': project, if (budget != null) 'budget': budget, if (note.text.trim().isNotEmpty) 'note': note.text.trim()}); if (s.mounted) Navigator.pop(s, true); }
        catch (e) { set(() { err = e.toString(); busy = false; }); } }, child: Text(L.t('Submit'))),
    ])))));
    if (ok == true && c.mounted) { toast(c, L.t('Customer submitted – our sales team will call within 15 minutes')); setState(() => k++); }
  }
  Widget home(BuildContext c) => Loader<List>(key: ValueKey('h$k'), load: () async => [await Api.I.get('/partner/me'), await Api.I.get('/me/notifications')], builder: (c, r, reload) { final m = Map.from(r[0]); final p = m['partner'];
    return ListView(padding: const EdgeInsets.fromLTRB(14, 0, 14, 90), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(margin: const EdgeInsets.only(top: 10), padding: const EdgeInsets.all(18), decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), gradient: const LinearGradient(colors: [Color(0xFF1F1B18), Color(0xFF3B2A1F), Color(0xFFC9632E)])),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${L.t('Namaste')}, ${p['contact_person'] ?? p['name']}', style: const TextStyle(color: Colors.white70)), Text('${p['name']}', style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800)), Text('${L.t('Commission')} ${p['commission_pct']}%', style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 12), FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: Colors.black87), onPressed: () => addCustomer(c), icon: const Icon(Icons.person_add_alt), label: Text(L.t('Submit a customer')))])),
      const SizedBox(height: 8),
      Row(children: [Expanded(child: _stat('My customers', '${m['leads']['total']}', Brand.blue, Icons.groups_outlined)), Expanded(child: _stat('Bookings', '${m['bookings']}', Brand.ok, Icons.verified_outlined))]),
      Row(children: [Expanded(child: _stat('Commission earned', crs(m['earned']), Brand.orange, Icons.currency_rupee)), Expanded(child: _stat('Due to you', crs(m['due']), const Color(0xFF7C3AED), Icons.account_balance_wallet_outlined))]),
      Card(child: ListTile(leading: const Icon(Icons.account_balance_outlined, color: Brand.blue), title: Text(L.t('Home loans of my customers'), style: const TextStyle(fontWeight: FontWeight.w800)), trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const PartnerLoansPage())))),
      _notes(List.from(r[1])),
    ]))]); });
  Widget leads(BuildContext c) => Loader<List>(key: ValueKey('l$k'), load: () async => List.from(await Api.I.get('/partner/leads')), builder: (c, list, reload) => list.isEmpty ? ListView(children: [const SizedBox(height: 90), Center(child: Text(L.t('No customers yet – press + to submit one')))]) : ListView(padding: const EdgeInsets.fromLTRB(10, 10, 10, 90), children: [
    for (final l in list) Card(child: ListTile(title: Text('${l['name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${l['phone']} · ${l['project'] ?? '—'}\n${L.t('Submitted')}: ${dmy(l['created_at'])}${l['last_visit'] != null ? '  ·  ${L.t('Site visit')}: ${dts(l['last_visit'])}' : ''}'), isThreeLine: true,
      trailing: SizedBox(width: 110, child: Align(alignment: Alignment.centerRight, child: stChip('${l['status']}')))))]));
  Widget units(BuildContext c) => Loader<Map>(load: () async => Map.from(await Api.I.get('/partner/inventory')), builder: (c, inv, reload) { final ps = List.from(inv['projects']);
    return ListView(padding: const EdgeInsets.fromLTRB(10, 10, 10, 90), children: [for (final p in ps) Card(child: ExpansionTile(title: Text('${p['name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${p['available']} ${L.t('free')} / ${p['total']} · ${L.t('Price from')} ${p['price_from'] != null ? crs(p['price_from']) : '—'}'), children: [
      Padding(padding: const EdgeInsets.fromLTRB(10, 0, 10, 12), child: Wrap(spacing: 6, runSpacing: 6, children: [for (final u in (inv['units'] as List).where((u) => u['project_id'] == p['id'])) Tooltip(message: '${u['config'] ?? ''} ${u['area_sqft'] ?? ''} sq ft ${u['facing'] ?? ''}', child: Container(width: 74, padding: const EdgeInsets.symmetric(vertical: 7), decoration: BoxDecoration(color: u['status'] == 'available' ? const Color(0xFFBFE8C4) : u['status'] == 'hold' ? const Color(0xFFF6E3A8) : const Color(0xFFDCD9D5), borderRadius: BorderRadius.circular(9)),
        child: Column(children: [Text('${u['label']}', style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.black87)), Text(u['status'] == 'available' && u['rate'] != null ? crs(u['rate']) : stl('${u['status']}'), style: const TextStyle(fontSize: 10.5, color: Colors.black54))])))]))]))]); });
  Future<void> addSub(BuildContext c) async {
    final name = TextEditingController(), person = TextEditingController(), phone = TextEditingController(); String? err; bool busy = false;
    final ok = await showModalBottomSheet<bool>(context: c, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Add sub-broker'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 4),
      Text(L.t('The sales team approves and sets the commission'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5)), const SizedBox(height: 10),
      TextField(controller: name, decoration: InputDecoration(labelText: '${L.t('Firm / name')} *')), const SizedBox(height: 8),
      TextField(controller: person, decoration: InputDecoration(labelText: L.t('Contact person'))), const SizedBox(height: 8),
      TextField(controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: '${L.t('Mobile Number')} *', prefixText: '+91 ')),
      if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Brand.err))), const SizedBox(height: 14),
      FilledButton(onPressed: busy ? null : () async {
        if (name.text.trim().isEmpty || phone.text.replaceAll(RegExp(r'\D'), '').length < 10) { set(() => err = L.t('Name and 10 digit mobile needed')); return; }
        set(() => busy = true);
        try { await Api.I.post('/partner/team', {'name': name.text.trim(), 'phone': phone.text.trim(), if (person.text.trim().isNotEmpty) 'contact_person': person.text.trim()}); if (s.mounted) Navigator.pop(s, true); }
        catch (e) { set(() { err = e.toString(); busy = false; }); } }, child: Text(L.t('Send for approval'))),
    ])))));
    if (ok == true && c.mounted) { toast(c, L.t('Sent – the sales team will approve and set the commission')); setState(() => k++); }
  }
  Widget teamPart(BuildContext c, Map t) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Section(L.t('My team')),
    if (t['mode'] != 'off') Card(child: ListTile(leading: const Icon(Icons.account_tree_outlined, color: Brand.primary), title: Text('${L.t('Team commission')} ${inr(t['earned'])}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${L.t('Paid')} ${inr(t['paid'])}'))),
    for (final x in t['direct']) Card(child: ListTile(dense: true, leading: const Icon(Icons.person_outline), title: Text('${x['name']}'), subtitle: Text(x['is_active'] == true ? '${x['bookings']} ${L.t('bookings')}' : L.t('Waiting for approval')))),
    if (t['mode'] != 'off') for (final b in t['bookings']) Card(child: ListTile(dense: true, title: Text('${b['seller']} · ${b['project']} ${b['unit']}'), subtitle: Text('${b['pct']}%  ·  ${L.t('Paid')} ${inr(b['paid'])}'), trailing: Text(inr(b['earned']), style: const TextStyle(fontWeight: FontWeight.w800)))),
    Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: OutlinedButton.icon(onPressed: () => addSub(c), icon: const Icon(Icons.person_add_alt_1), label: Text(L.t('Add sub-broker')))),
  ]);
  Widget money(BuildContext c) => Loader<Map>(key: ValueKey('m$k'), load: () async { final b = Map.from(await Api.I.get('/partner/bookings')); try { b['team'] = Map.from(await Api.I.get('/partner/team')); } catch (_) {} return b; }, builder: (c, d, reload) => ListView(padding: const EdgeInsets.fromLTRB(10, 10, 10, 90), children: [
    Section(L.t('Bookings & commission')), if ((d['bookings'] as List).isEmpty) Padding(padding: const EdgeInsets.all(20), child: Text(L.t('No bookings yet'))),
    for (final b in d['bookings']) Card(child: ListTile(title: Text('${b['buyer_name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${b['project']} · ${b['unit']} · ${dmy(b['booked_on'])}\n${L.t('Sale value')} ${crs(b['net'])}'), isThreeLine: true,
      trailing: SizedBox(width: 110, child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [Text(inr(b['commission']), style: const TextStyle(fontWeight: FontWeight.w800)), Text('${L.t('Paid')} ${inr(b['paid'])}', style: const TextStyle(fontSize: 11.5))])))),
    if ((d['payouts'] as List).isNotEmpty) ...[Section(L.t('Payments to you')), for (final p in d['payouts']) Card(child: ListTile(dense: true, leading: const Icon(Icons.check_circle, color: Brand.ok), title: Text(inr(p['amount'])), subtitle: Text('${dmy(p['paid_on'])}  ${p['reference'] ?? ''}')))],

    if (d['team'] is Map) teamPart(c, d['team'] as Map),
  ]));
  @override Widget build(BuildContext c) {
    final p = me?['partner'];
    final pages = [home(c), leads(c), units(c), money(c), PortalMe(title: '${p?['name'] ?? L.t('Channel partner')}', sub: '${p?['phone'] ?? ''}  ·  RERA ${p?['rera_no'] ?? '—'}')];
    return Scaffold(appBar: i == 4 ? null : AppBar(title: Text(L.t(['Channel partner', 'My customers', 'Available units', 'Commission', ''][i]))),
      floatingActionButton: i <= 1 ? FloatingActionButton(heroTag: 'cp_add', backgroundColor: Brand.orange, onPressed: () => addCustomer(c), child: const Icon(Icons.person_add_alt, color: Colors.white)) : null,
      body: IndexedStack(index: i, children: pages),
      bottomNavigationBar: NavigationBar(selectedIndex: i, onDestinationSelected: (x) => setState(() { i = x; k++; }), labelBehavior: NavigationDestinationLabelBehavior.alwaysShow, destinations: [
        NavigationDestination(icon: const Icon(Icons.home_outlined), label: L.t('Home')), NavigationDestination(icon: const Icon(Icons.groups_outlined), label: L.t('Customers')),
        NavigationDestination(icon: const Icon(Icons.grid_view_rounded), label: L.t('Units')), NavigationDestination(icon: const Icon(Icons.currency_rupee), label: L.t('Commission')), NavigationDestination(icon: const Icon(Icons.person_outline), label: L.t('Me'))]));
  }
}

/* ======================================================================== customer (buyer) */
class CustomerApp extends StatefulWidget { const CustomerApp({super.key}); @override State<CustomerApp> createState() => _CustS(); }
class _CustS extends State<CustomerApp> {
  int i = 0, k = 0, sel = 0;
  void _lang() { if (mounted) setState(() {}); }
  @override void initState() { super.initState(); L.lang.addListener(_lang); }
  @override void dispose() { L.lang.removeListener(_lang); super.dispose(); }
  Future<void> ask(BuildContext c, Map b) async {
    String? subject; final msg = TextEditingController(); String? err;
    final ok = await showModalBottomSheet<bool>(context: c, isScrollControlled: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(padding: EdgeInsets.fromLTRB(18, 8, 18, MediaQuery.of(s).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Ask / request'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final x in ['Payment / receipt', 'Home loan papers', 'Agreement / documents', 'Site visit', 'Change request', 'Possession', 'Other']) ChoiceChip(label: Text(L.t(x)), selected: subject == x, onSelected: (_) => set(() => subject = x))]),
      const SizedBox(height: 10), TextField(controller: msg, maxLines: 3, decoration: InputDecoration(labelText: L.t('Message'), suffixIcon: MicButton(controller: msg))),
      if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: const TextStyle(color: Brand.err))), const SizedBox(height: 14),
      FilledButton(onPressed: () async { if (subject == null || msg.text.trim().isEmpty) { set(() => err = L.t('Choose a subject and write the message')); return; }
        try { await Api.I.post('/customer/requests', {'booking_id': b['id'], 'subject': subject, 'message': msg.text.trim()}); if (s.mounted) Navigator.pop(s, true); } catch (e) { set(() => err = e.toString()); } }, child: Text(L.t('Send'))),
    ]))));
    if (ok == true && c.mounted) { toast(c, L.t('Sent – we will reply soon')); setState(() => k++); }
  }
  @override Widget build(BuildContext c) => Scaffold(body: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/customer/me'), await Api.I.get('/me/notifications')], builder: (c, r, reload) {
    final bs = List.from(r[0]['bookings']);
    if (bs.isEmpty) return Scaffold(body: Center(child: Padding(padding: const EdgeInsets.all(30), child: Column(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.home_work_outlined, size: 60, color: Brand.orange), const SizedBox(height: 10), Text(L.t('No active booking is linked to your mobile number yet. Please contact the sales team.'), textAlign: TextAlign.center), TextButton(onPressed: () async { await Api.I.setToken(null); if (c.mounted) Navigator.of(c).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false); }, child: Text(L.t('Log out')))]))));
    final b = Map.from(bs[sel.clamp(0, bs.length - 1)]); final sch = List.from(b['schedule']); final net = (b['net'] as num); final rec = (b['received'] as num); final pct = net > 0 ? (rec / net).clamp(0, 1).toDouble() : 0.0;
    Widget homeTab() => ListView(padding: const EdgeInsets.fromLTRB(14, 0, 14, 90), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (bs.length > 1) Padding(padding: const EdgeInsets.only(top: 8), child: DropdownButtonFormField<int>(value: sel, items: [for (var j = 0; j < bs.length; j++) DropdownMenuItem(value: j, child: Text('${bs[j]['project']} · ${bs[j]['unit']}'))], onChanged: (v) => setState(() => sel = v ?? 0))),
      Container(margin: const EdgeInsets.only(top: 10), padding: const EdgeInsets.all(18), decoration: BoxDecoration(borderRadius: BorderRadius.circular(22), gradient: const LinearGradient(colors: [Color(0xFFE4773C), Color(0xFFC95F28)])),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${L.t('Namaste')}, ${'${b['buyer_name']}'.split(' ').first} ${L.t('ji')} 🙏', style: const TextStyle(color: Colors.white70)), Text('${b['project']} · ${b['unit']}', style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800)), Text('${b['config'] ?? ''} ${b['area_sqft'] != null ? '· ${b['area_sqft']} sq ft' : ''} ${b['location'] != null ? '· ${b['location']}' : ''}', style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 14), Row(children: [Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Paid'), style: const TextStyle(color: Colors.white70)), Text(crs(rec), style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800))])), Column(crossAxisAlignment: CrossAxisAlignment.end, children: [Text(L.t('of'), style: const TextStyle(color: Colors.white70)), Text(crs(net), style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800))])]),
          const SizedBox(height: 8), ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: pct, minHeight: 8, color: Colors.white, backgroundColor: Colors.white24))])),
      if ((b['due_now'] as num) > 0) Card(color: Brand.err.withValues(alpha: .08), child: ListTile(leading: const Icon(Icons.payments_outlined, color: Brand.err), title: Text('${L.t('Payment due')}: ${inr(b['due_now'])}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(L.t('Please pay by RTGS / UPI and share the reference with us')), trailing: SizedBox(width: 44, child: IconButton(icon: const Icon(Icons.chat, color: Brand.ok), onPressed: () => ask(c, b))))),
      if (b['next'] != null && (b['due_now'] as num) == 0) Card(child: ListTile(leading: const Icon(Icons.event_note_outlined, color: Brand.blue), title: Text('${L.t('Next instalment')}: ${b['next']['stage']}'), subtitle: Text('${inr(b['next']['amount'])} · ${b['next']['due_date'] != null ? dmy(b['next']['due_date']) : L.t('when this construction stage is done')}'))),
      Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(children: [Text(L.t('Construction'), style: const TextStyle(fontWeight: FontWeight.w800)), const Spacer(), Text('${b['progress_pct']}%', style: const TextStyle(fontWeight: FontWeight.w800))]), const SizedBox(height: 6),
        ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: ((b['progress_pct'] as num) / 100).toDouble(), minHeight: 8, color: Brand.ok)), if ((b['updates'] as List).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${L.t('Latest')}: ${b['updates'][0]['text']}', style: const TextStyle(fontSize: 13)))]))),
      Card(child: ListTile(leading: const Icon(Icons.support_agent, color: Brand.orange), title: Text('${L.t('Your sales contact')}: ${b['sales_person'] ?? '—'}'), subtitle: Text('${b['sales_phone'] ?? ''}'), trailing: b['sales_phone'] == null ? null : SizedBox(width: 44, child: IconButton(icon: const Icon(Icons.call, color: Brand.blue), onPressed: () => launchUrl(Uri.parse('tel:${b['sales_phone']}')))))),
      Card(child: ListTile(leading: const Icon(Icons.key_outlined, color: Brand.orange), title: Text(L.t('Possession & handover'), style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(L.t('Checklist, keys, report a problem')), trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => BuyerPossessionPage(bookingId: b['id'] as int))))),
      Card(child: ListTile(leading: const Icon(Icons.account_balance_outlined, color: Brand.blue), title: Text(L.t('Home loan'), style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(L.t('Loan status, documents to upload, bank questions')), trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const CustomerLoanPage())))),
      OutlinedButton.icon(onPressed: () => ask(c, b), icon: const Icon(Icons.help_outline), label: Text(L.t('Ask / request'))),
      if ((b['requests'] as List).isNotEmpty) ...[Section(L.t('My requests')), for (final q in b['requests']) Card(child: ListTile(title: Text('${q['subject']}'), subtitle: Text('${q['message']}${q['reply'] != null ? '\n↳ ${q['reply']}' : ''}'), trailing: SizedBox(width: 80, child: Align(alignment: Alignment.centerRight, child: _pill(L.t('${q['status']}'), q['status'] == 'open' ? Brand.warn : Brand.ok)))))],
      _notes(List.from(r[1])),
    ]))]);
    Widget payTab() => ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 90), children: [
      Section('${L.t('Payment schedule')} – ${b['plan']}'),
      for (final s in sch) Card(child: ListTile(title: Text('${s['seq']}. ${s['stage']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('${inr(s['amount'])} · ${s['due_date'] != null ? dmy(s['due_date']) : L.t('when this construction stage is done')}${(s['paid'] as num) > 0 && s['state'] != 'paid' ? '\n${L.t('Paid')} ${inr(s['paid'])}' : ''}'),
        trailing: SizedBox(width: 100, child: Align(alignment: Alignment.centerRight, child: _pill(_schL(s), _sch('${s['state']}')))))),
      if (b['cost_sheet'] != null && (b['cost_sheet']['charges'] as List).isNotEmpty) ...[Section(L.t('Cost sheet')), Card(child: Column(children: [
        ListTile(dense: true, title: Text(L.t('Agreement value')), trailing: Text(inr(b['cost_sheet']['agreement_value']), style: const TextStyle(fontWeight: FontWeight.w800))),
        for (final x in b['cost_sheet']['charges']) ListTile(dense: true, title: Text('${x['name']}'), subtitle: Text(x['calc'] == 'pct' ? '${x['value']}%' : x['calc'] == 'per_sqft' ? '₹${x['value']}/sq ft' : ''), trailing: Text(inr(x['amount']))),
        ListTile(dense: true, title: Text(L.t('Total cost'), style: const TextStyle(fontWeight: FontWeight.w900)), trailing: Text(inr(b['cost_sheet']['total']), style: const TextStyle(fontWeight: FontWeight.w900, color: Brand.orange)))]))],
      Section(L.t('Receipts')),
      if ((b['receipts'] as List).isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(L.t('No payment yet'))),
      for (final x in b['receipts']) Card(child: ListTile(dense: true, leading: const Icon(Icons.receipt_long, color: Brand.ok), title: Text(inr(x['amount']), style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${x['receipt_no']} · ${dmy(x['paid_on'])} · ${x['mode']}'))),
      if (b['loan_bank'] != null) Card(child: ListTile(leading: const Icon(Icons.account_balance), title: Text('${L.t('Home loan')}: ${b['loan_bank']}'), subtitle: Text('${b['loan_status'] ?? ''}'.replaceAll('_', ' ')))),
    ]);
    Widget docsTab() => ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 90), children: [
      if ((b['documents'] as List).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('Documents (allotment letter, agreement, receipts) will appear here.'), textAlign: TextAlign.center)),
      for (final d in b['documents']) Card(child: ListTile(leading: Icon('${d['mime_type']}'.contains('pdf') ? Icons.picture_as_pdf : Icons.image_outlined, color: Brand.err), title: Text('${d['title']}'), subtitle: Text(dmy(d['created_at'])), trailing: const Icon(Icons.open_in_new), onTap: () => launchUrl(Uri.parse(Api.I.fileUrl('${d['file_id']}')), mode: LaunchMode.externalApplication))),
    ]);
    Widget updTab() => ListView(padding: const EdgeInsets.fromLTRB(12, 10, 12, 90), children: [
      if ((b['updates'] as List).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('No updates yet'), textAlign: TextAlign.center)),
      for (final u in b['updates']) Card(clipBehavior: Clip.antiAlias, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [if (u['photo_file_id'] != null) Image.network(Api.I.fileUrl('${u['photo_file_id']}'), height: 200, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox.shrink()), Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${u['text']}', style: const TextStyle(fontWeight: FontWeight.w700)), Text(dts(u['created_at']), style: const TextStyle(fontSize: 12))]))])),
    ]);
    final pages = [homeTab(), payTab(), docsTab(), updTab(), PortalMe(title: '${b['buyer_name']}', sub: '${r[0]['phone']}')];
    return Scaffold(appBar: i == 0 || i == 4 ? null : AppBar(title: Text(L.t(['', 'Payments', 'Documents', 'Construction updates', ''][i]))),
      body: SafeArea(top: i == 0, bottom: false, child: IndexedStack(index: i, children: pages)),
      bottomNavigationBar: NavigationBar(selectedIndex: i, onDestinationSelected: (x) => setState(() => i = x), labelBehavior: NavigationDestinationLabelBehavior.alwaysShow, destinations: [
        NavigationDestination(icon: const Icon(Icons.home_outlined), label: L.t('My home')), NavigationDestination(icon: const Icon(Icons.payments_outlined), label: L.t('Payments')),
        NavigationDestination(icon: const Icon(Icons.description_outlined), label: L.t('Documents')), NavigationDestination(icon: const Icon(Icons.construction), label: L.t('Updates')), NavigationDestination(icon: const Icon(Icons.person_outline), label: L.t('Me'))]));
  }));
}
