import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sdi_employee/screens/vastu.dart';

/// Vastu rules: degrees → zone / pada, verdicts, nearest right place, remedies.
void main() {
  final x = VastuRules(jsonDecode(File('assets/vastu.json').readAsStringSync()) as Map);
  String pada(double h) => x.padas[VastuRules.padaAt(h)]; String zone(double h) => '${x.zones[VastuRules.zoneAt(h)]['code']}';
  test('degrees', () {
    expect([pada(8), pada(61), pada(70), pada(86), pada(359.9), pada(360)], ['N5', 'E2', 'E3', 'E4', 'N4', 'N5']);
    expect([zone(0), zone(11.2), zone(11.3), zone(348.8), zone(135), zone(225)], ['N', 'N', 'NNE', 'N', 'SE', 'SW']);
  });
  test('data is complete', () {
    expect(x.zones.length, 17); expect(x.padas.toSet().length, 32); expect(x.devtas.length, 32); expect((x.d['door'] as String).length, 32); expect(x.rooms.length, 20);
    for (final r in x.rooms) { if (r['id'] != 'door') expect(RegExp(r'^[gob]{17}$').hasMatch(r['v']), true, reason: '${r['id']}');
      for (var h = 0.0; h < 360; h += 7.5) { expect(x.best(r['id'], h), isNotEmpty); final b = x.best(r['id'], h).first; expect(x.verdict(r['id'], b.$1, false), 'g', reason: '${r['id']} ${b.$1}'); }
      for (var z = 0; z < 17; z++) { for (final f in x.remedies(r['id'], z)) { expect(f.$2.contains('{'), false); } } }
  });
  test('verdicts', () {
    expect(x.verdict('kitchen', 135, false), 'g'); expect(x.verdict('toilet', 45, false), 'b'); expect(x.verdict('pooja', 45, false), 'g'); expect(x.verdict('master', 225, false), 'g'); expect(x.verdict('door', 75, false), 'g'); expect(x.verdict('door', 0, true), 'b');
    expect(x.remedies('toilet', 2).any((f) => f.$2.contains('पट्टी')), false); expect(x.remedies('toilet', 10).any((f) => f.$2.contains('पीतल')), true);
  });
}
