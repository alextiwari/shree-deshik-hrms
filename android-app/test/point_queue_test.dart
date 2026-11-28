import 'package:flutter_test/flutter_test.dart';
import 'package:sdi_workforce/core/point_queue.dart';

Fix f(int s, {bool mock = false}) => Fix(at: DateTime.utc(2026, 11, 28, 9, 0, s), lat: 21.1702, lng: 72.8311, accuracyM: 8, isMocked: mock);

void main() {
  test('keeps order, ignores exact duplicates, sends oldest first in batches', () {
    final q = PointQueue(batchSize: 2);
    q.add(f(1)); q.add(f(1)); q.add(f(2)); q.add(f(3));
    expect(q.length, 3);
    final b = q.nextBatch();
    expect(b.map((x) => x.at.second), [1, 2]);
    q.confirm(b);
    expect(q.items.map((x) => x.at.second), [3]);
  });
  test('drops the oldest when the phone was offline too long', () {
    final q = PointQueue(maxSize: 3);
    for (var i = 0; i < 5; i++) { q.add(f(i)); }
    expect(q.items.map((x) => x.at.second), [2, 3, 4]);
  });
  test('JSON matches what the server expects and survives an app restart', () {
    final q = PointQueue()..add(Fix(at: DateTime.utc(2026, 11, 28, 9), lat: 21.17021234, lng: 72.8311, accuracyM: 8, speedMps: -1, batteryPct: 80, isMocked: true));
    final j = q.toJson().first;
    expect(j, {'recordedAt': '2026-11-28T09:00:00.000Z', 'lat': 21.170212, 'lng': 72.8311, 'accuracyM': 8, 'batteryPct': 80, 'isMocked': true}); // negative speed = unknown → left out
    final r = PointQueue()..restore(q.toJson());
    expect(r.items.first.isMocked, true);
    expect(r.items.first.at, DateTime.utc(2026, 11, 28, 9));
  });
}
