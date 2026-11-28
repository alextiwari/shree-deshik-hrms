import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api.dart';
import '../core/branding.dart';
import '../core/format.dart';
import '../core/session.dart';
import '../ui/widgets.dart';

/// Module 22 on the phone: my tasks with photo updates; managers also review submitted work.
class TasksScreen extends StatefulWidget {
  const TasksScreen({super.key});
  @override
  State<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends State<TasksScreen> {
  Key k = UniqueKey();
  bool review = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(review ? 'Tasks to review' : 'My tasks'), actions: [
          if (Session.I.isManager) TextButton(onPressed: () => setState(() { review = !review; k = UniqueKey(); }), child: Text(review ? 'My tasks' : 'Review', style: const TextStyle(color: Colors.white))),
        ]),
        body: Loader<List<dynamic>>(
          key: k,
          load: () async => await Api.I.get('/tasks', review ? {'status': 'review'} : {'view': 'mine'}) as List,
          builder: (context, list, reload) => ListView(children: [
            if (list.isEmpty) Empty(review ? 'Nothing submitted for your review' : 'No tasks assigned to you'),
            for (final t in list)
              Card(
                child: ListTile(
                  title: Text('${(t as Map)['title']}'),
                  subtitle: Text('${t['task_no']}${review ? ' · ${t['assignee_name']}' : ''} · due ${fmtDate(t['due_date'])}${t['project_name'] != null ? ' · ${t['project_name']}' : ''}'),
                  trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [StatusChip(t['status'] as String), const SizedBox(height: 4), Text('${t['progress']}%', style: const TextStyle(fontSize: 12))]),
                  leading: Icon(Icons.flag, color: switch (t['priority']) { 'urgent' => Branding.I.danger, 'high' => Branding.I.warning, _ => Branding.I.muted }),
                  onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => TaskDetail(id: t['id'] as int))).then((_) => reload()),
                ),
              ),
          ]),
        ),
      );
}

class TaskDetail extends StatefulWidget {
  const TaskDetail({super.key, required this.id});
  final int id;
  @override
  State<TaskDetail> createState() => _TaskDetailState();
}

class _TaskDetailState extends State<TaskDetail> {
  Key k = UniqueKey();
  final note = TextEditingController();
  double progress = 0;
  final photos = <XFile>[];

  Future<void> update(Map t, {String? status}) async {
    final ok = await run(context, () => Api.I.multipart('/tasks/${widget.id}/update', {
          if (note.text.isNotEmpty) 'note': note.text,
          if (status == null) 'progress': progress.round().toString(),
          if (status != null) 'status': status,
        }, [for (final p in photos) Upload('photos', p.path, 'image/jpeg')]), status == 'completed' ? (t['requires_approval'] == true ? 'Sent for approval' : 'Completed') : 'Update posted');
    if (ok) setState(() { note.clear(); photos.clear(); k = UniqueKey(); });
  }

  Future<void> review(String decision) async {
    if (decision == 'reopen' && note.text.trim().isEmpty) {
      toast(context, 'Write what still needs to be done', bad: true);
      return;
    }
    final ok = await run(context, () => Api.I.post('/tasks/${widget.id}/review', {'decision': decision, if (note.text.isNotEmpty) 'note': note.text}), decision == 'complete' ? 'Marked completed' : 'Sent back');
    if (ok) setState(() { note.clear(); k = UniqueKey(); });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Task')),
        body: Loader<Map>(
          key: k,
          load: () async {
            final t = Map<String, dynamic>.from(await Api.I.get('/tasks/${widget.id}') as Map);
            progress = (t['progress'] as num).toDouble();
            return t;
          },
          builder: (context, t, reload) {
            final mine = t['assigned_to'] == Session.I.employeeId;
            final open = !['completed', 'cancelled', 'submitted'].contains(t['status']);
            return ListView(padding: const EdgeInsets.all(12), children: [
              Text('${t['title']}', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 4),
              Wrap(spacing: 8, children: [StatusChip(t['status'] as String), Text('${t['task_no']} · due ${fmtDate(t['due_date'])}')]),
              if (t['description'] != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${t['description']}')),
              if (mine && open) ...[
                const Section('Post an update'),
                TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'What did you do?')),
                Row(children: [const Text('Progress'), Expanded(child: Slider(value: progress, max: 100, divisions: 10, label: '${progress.round()}%', onChanged: (v) => setState(() => progress = v)))]),
                Wrap(spacing: 8, children: [
                  OutlinedButton.icon(onPressed: () async { final p = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600); if (p != null) setState(() => photos.add(p)); }, icon: const Icon(Icons.photo_camera), label: Text('Photo${photos.isEmpty ? '' : ' (${photos.length})'}')),
                  OutlinedButton(onPressed: () => update(t), child: const Text('Post update')),
                  FilledButton(onPressed: () => update(t, status: 'completed'), child: const Text('Mark done')),
                ]),
              ],
              if (!mine && !['completed', 'cancelled'].contains(t['status'])) ...[
                const Section('Your review'),
                TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'Note to the employee')),
                const SizedBox(height: 8),
                Row(children: [
                  if (t['status'] == 'submitted') Expanded(child: OutlinedButton(onPressed: () => review('reopen'), child: const Text('Send back'))),
                  const SizedBox(width: 8),
                  Expanded(child: FilledButton(onPressed: () => review('complete'), child: const Text('Approve completion'))),
                ]),
              ],
              const Section('History'),
              for (final u in (t['updates'] as List).reversed)
                ListTile(
                  dense: true,
                  leading: const Icon(Icons.circle, size: 10),
                  title: Text('${'${(u as Map)['status'] ?? 'update'}'.replaceAll('_', ' ')}${u['progress'] != null ? ' · ${u['progress']}%' : ''} · ${u['login']}'),
                  subtitle: Text('${fmtDate(u['at'])} ${fmtTime(u['at'])}${u['note'] != null ? '\n${u['note']}' : ''}'),
                ),
              Text('${(t['attachments'] as List).length} photo(s) attached – open them in the admin web', style: TextStyle(color: Branding.I.muted, fontSize: 12)),
            ]);
          },
        ),
      );
}
