/// Location fixes waiting to be sent (kept when the phone is offline, sent in batches).
/// Pure Dart – unit-tested in test/point_queue_test.dart.
class Fix {
  Fix({required this.at, required this.lat, required this.lng, required this.accuracyM, this.speedMps, this.batteryPct, this.isMocked = false});
  final DateTime at;
  final double lat, lng;
  final int accuracyM;
  final double? speedMps;
  final int? batteryPct;
  final bool isMocked;

  Map<String, dynamic> toJson() => {
        'recordedAt': at.toUtc().toIso8601String(),
        'lat': double.parse(lat.toStringAsFixed(6)),
        'lng': double.parse(lng.toStringAsFixed(6)),
        'accuracyM': accuracyM,
        if (speedMps != null && speedMps! >= 0) 'speedMps': double.parse(speedMps!.toStringAsFixed(2)),
        if (batteryPct != null) 'batteryPct': batteryPct,
        'isMocked': isMocked,
      };
  static Fix fromJson(Map<String, dynamic> j) => Fix(
        at: DateTime.parse(j['recordedAt'] as String),
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        accuracyM: (j['accuracyM'] as num).toInt(),
        speedMps: (j['speedMps'] as num?)?.toDouble(),
        batteryPct: (j['batteryPct'] as num?)?.toInt(),
        isMocked: j['isMocked'] == true,
      );
}

class PointQueue {
  PointQueue({this.maxSize = 2000, this.batchSize = 200});
  final int maxSize, batchSize;
  final List<Fix> _items = [];

  int get length => _items.length;
  bool get isEmpty => _items.isEmpty;
  List<Fix> get items => List.unmodifiable(_items);

  /// adds a fix; ignores exact duplicates; drops the oldest when full (a long offline day)
  void add(Fix f) {
    if (_items.isNotEmpty && _items.last.at == f.at) return;
    _items.add(f);
    if (_items.length > maxSize) _items.removeRange(0, _items.length - maxSize);
  }

  /// the next batch to send (oldest first)
  List<Fix> nextBatch() => _items.take(batchSize).toList();

  /// remove a batch after the server has stored it
  void confirm(List<Fix> sent) {
    final keys = sent.map((f) => f.at.microsecondsSinceEpoch).toSet();
    _items.removeWhere((f) => keys.contains(f.at.microsecondsSinceEpoch));
  }

  void clear() => _items.clear();

  List<Map<String, dynamic>> toJson() => _items.map((f) => f.toJson()).toList();
  void restore(List<dynamic> j) {
    _items
      ..clear()
      ..addAll(j.map((e) => Fix.fromJson(Map<String, dynamic>.from(e as Map))));
  }
}
