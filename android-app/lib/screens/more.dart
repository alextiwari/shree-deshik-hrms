import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../core/alerts.dart';
import '../core/api.dart';
import '../core/branding.dart';
import '../core/format.dart';
import '../core/session.dart';
import '../core/tracking.dart';
import '../main.dart' show ChangePasswordScreen;
import '../ui/widgets.dart';

class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key});
  @override
  Widget build(BuildContext context) {
    void go(Widget w) => Navigator.push(context, MaterialPageRoute(builder: (_) => w));
    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: ListView(children: [
        ListTile(leading: const Icon(Icons.receipt_long), title: const Text('Expenses & bills'), onTap: () => go(const ExpensesScreen())),
        ListTile(leading: const Icon(Icons.payments_outlined), title: const Text('Payslips'), onTap: () => go(const PayslipsScreen())),
        ListTile(leading: const Icon(Icons.edit_note), title: const Text('Daily work log'), onTap: () => go(const WorkLogScreen())),
        ListTile(leading: const Icon(Icons.devices_other), title: const Text('Company assets with me'), onTap: () => go(const AssetsScreen())),
        ListTile(leading: const Icon(Icons.notifications_outlined), title: const Text('Notifications'), onTap: () => go(const NotificationsScreen())),
        ListTile(leading: const Icon(Icons.person_outline), title: const Text('Profile, location & sounds'), onTap: () => go(const ProfileScreen())),
        const Divider(),
        ListTile(leading: Icon(Icons.logout, color: Branding.I.danger), title: const Text('Log out'), onTap: () async {
          if (DutyTracker.I.active) {
            toast(context, 'Punch out first – you are on duty', bad: true);
            return;
          }
          await Session.I.logout();
        }),
        Padding(padding: const EdgeInsets.all(16), child: Text('${Branding.I.companyName} · ${Session.I.serverUrl}', style: TextStyle(color: Branding.I.muted, fontSize: 12))),
      ]),
    );
  }
}

// ---------------- Expenses (Modules 16–18) ----------------
class ExpensesScreen extends StatefulWidget {
  const ExpensesScreen({super.key});
  @override
  State<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends State<ExpensesScreen> {
  Key k = UniqueKey();
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('My expense claims')),
        floatingActionButton: FloatingActionButton.extended(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const NewClaimScreen())).then((_) => setState(() => k = UniqueKey())), icon: const Icon(Icons.add), label: const Text('New claim')),
        body: Loader<List<dynamic>>(
          key: k,
          load: () async => await Api.I.get('/expenses/claims', {'mine': 'true'}) as List,
          builder: (context, list, reload) => ListView(children: [
            if (list.isEmpty) const Empty('No claims yet. Tap “New claim” and photograph your bills.'),
            for (final c in list)
              Card(
                child: ListTile(
                  title: Text('${(c as Map)['claim_no'] ?? 'Draft'} · ${c['title']}'),
                  subtitle: Text('Claimed ${inr(c['submitted_amount'])} · approved ${inr(c['approved_amount'])} · paid ${inr(c['paid_amount'])}'),
                  trailing: StatusChip(c['status'] as String),
                  onTap: ['draft', 'info_requested'].contains(c['status']) ? () => Navigator.push(context, MaterialPageRoute(builder: (_) => ClaimBills(claim: c))).then((_) => reload()) : null,
                ),
              ),
            const SizedBox(height: 90),
          ]),
        ),
      );
}

class NewClaimScreen extends StatefulWidget {
  const NewClaimScreen({super.key});
  @override
  State<NewClaimScreen> createState() => _NewClaimScreenState();
}

class _Line {
  DateTime date = DateTime.now();
  Map? category;
  final desc = TextEditingController();
  final amount = TextEditingController();
  XFile? bill;
}

class _NewClaimScreenState extends State<NewClaimScreen> {
  final title = TextEditingController();
  final lines = [_Line()];
  List<Map> cats = [];
  bool busy = false;
  @override
  void initState() {
    super.initState();
    Api.I.get('/expenses/categories').then((v) => setState(() => cats = (v as List).cast<Map>().where((c) => c['is_active'] == true).toList())).catchError((_) {});
  }

  Future<void> save({required bool submit}) async {
    if (title.text.trim().length < 3) {
      toast(context, 'Give the claim a title', bad: true);
      return;
    }
    setState(() => busy = true);
    try {
      final items = [
        for (final l in lines)
          if (l.category != null)
            {
              'expenseDate': ymd(l.date), 'categoryId': l.category!['id'], 'description': l.desc.text,
              if (l.category!['unit'] == 'amount') 'amount': double.tryParse(l.amount.text) ?? 0 else 'quantity': double.tryParse(l.amount.text) ?? 0,
            }
      ];
      final claim = Map<String, dynamic>.from(await Api.I.post('/expenses/claims', {'title': title.text, 'items': items}) as Map);
      final saved = (claim['items'] as List).cast<Map>();
      for (var i = 0; i < lines.length && i < saved.length; i++) {
        final b = lines[i].bill;
        if (b != null) await Api.I.multipart('/expenses/claims/${claim['id']}/attachments', {'itemId': '${saved[i]['id']}'}, [Upload('files', b.path, mimeFor(b.path))]);
      }
      if (submit) await Api.I.post('/expenses/claims/${claim['id']}/submit');
      if (mounted) {
        toast(context, submit ? 'Submitted – Accounts will review it' : 'Saved as draft');
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, bad: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('New expense claim')),
        body: ListView(padding: const EdgeInsets.all(12), children: [
          TextField(controller: title, decoration: const InputDecoration(labelText: 'Title (e.g. Kim vendor visit)')),
          for (final l in lines)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(10),
                child: Column(children: [
                  DropdownButtonFormField<Map>(
                    value: l.category,
                    decoration: const InputDecoration(labelText: 'Category'),
                    items: [for (final c in cats) DropdownMenuItem(value: c, child: Text('${c['name']}${c['unit'] != 'amount' ? ' (per ${c['unit']})' : ''}'))],
                    onChanged: (v) => setState(() => l.category = v),
                  ),
                  const SizedBox(height: 8),
                  TextField(controller: l.desc, decoration: const InputDecoration(labelText: 'What for')),
                  const SizedBox(height: 8),
                  Row(children: [
                    Expanded(child: TextField(controller: l.amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.category?['unit'] == 'km' ? 'Kilometres' : l.category?['unit'] == 'trip' ? 'Trips' : 'Amount ₹'))),
                    TextButton(onPressed: () async { final d = await showDatePicker(context: context, firstDate: DateTime.now().subtract(const Duration(days: 90)), lastDate: DateTime.now(), initialDate: l.date); if (d != null) setState(() => l.date = d); }, child: Text(fmtDate(ymd(l.date)))),
                  ]),
                  Row(children: [
                    TextButton.icon(onPressed: () async { final p = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 75, maxWidth: 2000); if (p != null) setState(() => l.bill = p); }, icon: const Icon(Icons.photo_camera), label: Text(l.bill == null ? 'Photo of bill${l.category?['requires_receipt'] == true ? ' (required)' : ''}' : 'Bill attached ✔')),
                    TextButton(onPressed: () async { final p = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 75, maxWidth: 2000); if (p != null) setState(() => l.bill = p); }, child: const Text('Gallery')),
                    const Spacer(),
                    if (lines.length > 1) IconButton(onPressed: () => setState(() => lines.remove(l)), icon: const Icon(Icons.delete_outline)),
                  ]),
                ]),
              ),
            ),
          TextButton.icon(onPressed: () => setState(() => lines.add(_Line())), icon: const Icon(Icons.add), label: const Text('Add another expense')),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: busy ? null : () => save(submit: false), child: const Text('Save draft'))),
            const SizedBox(width: 8),
            Expanded(child: FilledButton(onPressed: busy ? null : () => save(submit: true), child: Text(busy ? 'Sending…' : 'Submit'))),
          ]),
        ]),
      );
}

/// add bills to a draft / “more information requested” claim and (re)submit
class ClaimBills extends StatelessWidget {
  const ClaimBills({super.key, required this.claim});
  final Map claim;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('${claim['claim_no'] ?? 'Draft'}')),
        body: Loader<Map>(
          load: () async => Map<String, dynamic>.from(await Api.I.get('/expenses/claims/${claim['id']}') as Map),
          builder: (context, c, reload) => ListView(padding: const EdgeInsets.all(12), children: [
            if (c['status'] == 'info_requested') Card(color: Branding.I.warning.withValues(alpha: 0.1), child: Padding(padding: const EdgeInsets.all(12), child: Text('Accounts asked: ${((c['events'] as List).lastWhere((e) => e['action'] == 'info_requested', orElse: () => {}) as Map)['comment'] ?? ''}'))),
            for (final i in c['items'] as List) ListTile(title: Text('${(i as Map)['description']}'), subtitle: Text('${i['category']} · ${fmtDate(i['expense_date'])}'), trailing: Text(inr(i['amount']))),
            Text('${(c['attachments'] as List).where((a) => a['removed_at'] == null).length} bill(s) attached'),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () async {
                final p = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 75, maxWidth: 2000);
                if (p != null && context.mounted) await run(context, () => Api.I.multipart('/expenses/claims/${c['id']}/attachments', {}, [Upload('files', p.path, 'image/jpeg')]), 'Bill added');
                reload();
              },
              icon: const Icon(Icons.photo_camera),
              label: const Text('Add bill photo'),
            ),
            const SizedBox(height: 8),
            FilledButton(onPressed: () async { final ok = await run(context, () => Api.I.post('/expenses/claims/${c['id']}/submit'), 'Submitted'); if (ok && context.mounted) Navigator.pop(context); }, child: const Text('Submit')),
          ]),
        ),
      );
}

// ---------------- Payslips (Module 9) ----------------
class PayslipsScreen extends StatelessWidget {
  const PayslipsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('My payslips')),
        body: Loader<List<dynamic>>(
          load: () async => await Api.I.get('/me/payslips') as List,
          builder: (context, list, _) => ListView(children: [
            if (list.isEmpty) const Empty('Payslips appear here after payroll is finalised for a month.'),
            for (final p in list)
              Card(
                child: ListTile(
                  title: Text('${(p as Map)['period']}'),
                  subtitle: Text('Gross ${inr(p['gross'])} · payable days ${p['payable_days']}'),
                  trailing: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Text(inr(p['net']), style: const TextStyle(fontWeight: FontWeight.w800)), const Text('net', style: TextStyle(fontSize: 11))]),
                  onTap: () async {
                    try {
                      final b = await Api.I.bytes('/me/payslips/${p['period']}/pdf');
                      final dir = await getApplicationDocumentsDirectory();
                      final f = File('${dir.path}/Payslip-${p['period']}.pdf');
                      await f.writeAsBytes(b, flush: true);
                      await OpenFilex.open(f.path);
                    } catch (e) {
                      if (context.mounted) toast(context, e.toString(), bad: true);
                    }
                  },
                ),
              ),
          ]),
        ),
      );
}

// ---------------- Work log (Module 16) ----------------
class WorkLogScreen extends StatefulWidget {
  const WorkLogScreen({super.key});
  @override
  State<WorkLogScreen> createState() => _WorkLogScreenState();
}

class _WorkLogScreenState extends State<WorkLogScreen> {
  Key k = UniqueKey();
  static const acts = {'site_work': 'Site work', 'site_visit': 'Site visit', 'client_meeting': 'Client meeting', 'vendor_meeting': 'Vendor meeting', 'purchase': 'Purchase', 'travel': 'Travel', 'office_work': 'Office work', 'other': 'Other'};
  Future<void> add() async {
    var act = 'site_work';
    final desc = TextEditingController(), outcome = TextEditingController(), km = TextEditingController();
    await sheet(context, StatefulBuilder(builder: (c, set) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Today’s work', style: Theme.of(c).textTheme.titleLarge),
          DropdownButtonFormField<String>(value: act, items: [for (final e in acts.entries) DropdownMenuItem(value: e.key, child: Text(e.value))], onChanged: (v) => set(() => act = v!)),
          TextField(controller: desc, maxLines: 3, decoration: const InputDecoration(labelText: 'What you did')),
          TextField(controller: outcome, decoration: const InputDecoration(labelText: 'Result (optional)')),
          TextField(controller: km, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Distance travelled km (optional)')),
          const SizedBox(height: 12),
          FilledButton(onPressed: () async {
            final ok = await run(c, () => Api.I.post('/work-logs', {'logDate': ymd(DateTime.now()), 'activity': act, 'description': desc.text, if (outcome.text.isNotEmpty) 'outcome': outcome.text, if (km.text.isNotEmpty) 'distanceKm': double.tryParse(km.text) ?? 0}), 'Saved');
            if (ok && c.mounted) Navigator.pop(c);
          }, child: const Text('Save')),
        ])));
    setState(() => k = UniqueKey());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Daily work log')),
        floatingActionButton: FloatingActionButton(onPressed: add, child: const Icon(Icons.add)),
        body: Loader<List<dynamic>>(
          key: k,
          load: () async => await Api.I.get('/work-logs', {'mine': 'true'}) as List,
          builder: (context, list, _) => ListView(children: [
            if (list.isEmpty) const Empty('Nothing logged yet'),
            for (final l in list) ListTile(title: Text('${(l as Map)['description']}'), subtitle: Text('${fmtDate(l['log_date'])} · ${acts[l['activity']] ?? l['activity']}${l['distance_km'] != null ? ' · ${l['distance_km']} km' : ''}')),
          ]),
        ),
      );
}

// ---------------- Assets (Modules 13–14) ----------------
class AssetsScreen extends StatelessWidget {
  const AssetsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Company assets with me')),
        body: Loader<List<dynamic>>(
          load: () async => await Api.I.get('/me/assets') as List,
          builder: (context, list, reload) => ListView(children: [
            if (list.isEmpty) const Empty('No company assets issued to you'),
            for (final a in list)
              Card(
                child: ListTile(
                  title: Text('${(a as Map)['asset_code']} · ${a['name']}'),
                  subtitle: Text('${a['category']} · issued ${fmtDate(a['issued_on'])} (${a['issue_condition']})${a['closed_reason'] != null ? '\n${a['closed_reason']} ${fmtDate(a['returned_on'])}' : ''}'),
                  trailing: a['closed_reason'] != null
                      ? const StatusChip('returned')
                      : a['acknowledged_at'] != null
                          ? const StatusChip('acknowledged')
                          : FilledButton(onPressed: () async { await run(context, () => Api.I.post('/assets/assignments/${a['id']}/acknowledge', {}), 'Thank you'); reload(); }, child: const Text('Received')),
                ),
              ),
          ]),
        ),
      );
}

// ---------------- Notifications ----------------
class NotificationsScreen extends StatelessWidget {
  const NotificationsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Notifications'), actions: [IconButton(icon: const Icon(Icons.done_all), onPressed: () => Api.I.post('/notifications/read-all'))]),
        body: Loader<List<dynamic>>(
          load: () async => await Api.I.get('/notifications') as List,
          builder: (context, list, reload) => ListView(children: [
            if (list.isEmpty) const Empty('No notifications'),
            for (final n in list)
              ListTile(
                tileColor: (n as Map)['is_read'] == true ? null : Branding.I.primary.withValues(alpha: 0.06),
                title: Text('${n['title']}', style: TextStyle(fontWeight: n['is_read'] == true ? FontWeight.normal : FontWeight.w700)),
                subtitle: Text('${n['body']}\n${fmtDate(n['created_at'])} ${fmtTime(n['created_at'])}'),
                isThreeLine: true,
                trailing: n['is_approval_request'] == true ? const StatusChip('pending') : null,
                onTap: () async { await Api.I.post('/notifications/${n['id']}/read'); reload(); },
              ),
          ]),
        ),
      );
}

// ---------------- Profile: consent, sounds, password ----------------
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  Key k = UniqueKey();
  static const events = {'greeting_morning': 'Good morning', 'check_in_success': 'Punch-in success', 'check_out_thanks': 'Punch-out thank you', 'missing_attendance': 'Attendance not marked', 'duty_end': 'Duty ending', 'reminder': 'Reminders', 'task_assigned': 'New task', 'approval_request': 'Approval needed', 'announcement': 'Announcements'};
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Profile & settings')),
        body: Loader<List<dynamic>>(
          key: k,
          load: () => Future.wait([Api.I.get('/me/profile'), Api.I.get('/me/sounds/prefs'), Api.I.get('/sounds')]),
          builder: (context, d, reload) {
            final p = d[0] as Map;
            final prefs = (d[1] as List).cast<Map>();
            final sounds = (d[2] as List).cast<Map>().where((s) => s['is_active'] == true).toList();
            return ListView(children: [
              ListTile(title: Text('${p['full_name']}'), subtitle: Text('${p['code']} · ${p['designation'] ?? ''} · ${p['department'] ?? ''}\nManager: ${p['manager_name'] ?? '—'}'), isThreeLine: true),
              SwitchListTile(
                title: const Text('GPS attendance & duty tracking'),
                subtitle: const Text('Location only between punch-in and punch-out. Turning this off stops tracking immediately – you then cannot punch in with GPS.'),
                value: p['gps_consent'] == true,
                onChanged: (v) async {
                  if (!v) {
                    await DutyTracker.I.flush();
                    await DutyTracker.I.stop();
                  }
                  if (!context.mounted) return;
                  await run(context, () => Api.I.post('/me/gps-consent', {'consent': v}), v ? 'Consent given' : 'Consent withdrawn – tracking stopped');
                  setState(() => k = UniqueKey());
                },
              ),
              const Section('Alert sounds'),
              for (final e in events.entries)
                ListTile(
                  dense: true,
                  title: Text(e.value),
                  trailing: DropdownButton<int?>(
                    value: prefs.firstWhere((x) => x['eventKey'] == e.key, orElse: () => {})['soundId'] as int?,
                    items: [const DropdownMenuItem<int?>(value: null, child: Text('Phone default')), for (final s in sounds) DropdownMenuItem<int?>(value: s['id'] as int, child: Text('${s['owner_employee_id'] != null ? '★ ' : ''}${s['name']}'))],
                    onChanged: (v) async {
                      await run(context, () => Api.I.put('/me/sounds/prefs', {'eventKey': e.key, 'soundId': v}), 'Saved');
                      if (v != null) await Alerts.I.play(v);
                      setState(() => k = UniqueKey());
                    },
                  ),
                ),
              Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: Text('Android may still silence alerts (Do Not Disturb, battery saver). Allow notifications and set battery to “Unrestricted” for this app for reliable reminders.', style: TextStyle(color: Branding.I.muted, fontSize: 12))),
              ListTile(leading: const Icon(Icons.sync), title: const Text('Refresh reminders now'), onTap: () async { final n = await Alerts.I.syncSchedule().catchError((_) => 0); if (context.mounted) toast(context, '$n reminder(s) scheduled for the next 7 days'); }),
              ListTile(leading: const Icon(Icons.lock_outline), title: const Text('Change password'), onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ChangePasswordScreen()))),
            ]);
          },
        ),
      );
}
