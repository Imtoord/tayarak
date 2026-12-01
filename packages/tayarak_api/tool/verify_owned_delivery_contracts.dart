import 'dart:convert';
import 'dart:io';

import 'package:tayarak_api/tayarak_api.dart';

/// Explicit local native-HTTP contract evidence, separate from mocked unit
/// fixtures and physical/browser/device testing. Never prints private DTOs.
void main(List<String> args) {
  if (args.length != 1) {
    throw const FormatException(
      'One explicit local synthetic contract fixture required',
    );
  }
  final fixture = jsonObject(jsonDecode(File(args.single).readAsStringSync()));
  if (fixture['mode'] != 'SYNTHETIC_OWNED_DELIVERY_CONTRACTS_ONLY' ||
      fixture['protocolVersion'] != 1 ||
      fixture['physicalDeliveryVerified'] != false ||
      fixture['financialMovement'] != false ||
      fixture['providerSending'] != false) {
    throw const FormatException('Owned synthetic delivery fixture required');
  }
  final order = text(fixture['orderId']), records = objects(fixture['records']);
  if (records.isEmpty) {
    throw const FormatException('Native HTTP records required');
  }
  final kinds = <String>{}, roles = <String>{};
  for (final record in records) {
    final role = text(record['role']),
        kind = text(record['kind']),
        value = jsonObject(record['value']);
    if (!['RIDER', 'CUSTOMER'].contains(role)) {
      throw const FormatException('Fixed original audience required');
    }
    switch (kind) {
      case 'capabilities':
        DeliveryCapabilities.fromJson(value, role);
      case 'statements':
        DeliveryStatementsView.fromJson(value, order, role);
      case 'completion':
        DeliveryCompletionView.fromJson(value, order, role);
      case 'riderReceipt':
        if (role != 'RIDER') {
          throw const FormatException('Original Rider receipt required');
        }
        DeliveryStatementEvent.fromJson(value, order, 1, role);
      case 'completionReceipt':
        if (role != 'CUSTOMER') {
          throw const FormatException('Original customer receipt required');
        }
        DeliveryCompletionReceipt.fromJson(value, order, role);
      case 'targets':
        if (role != 'RIDER') {
          throw const FormatException('Original Rider discovery required');
        }
        DeliveryTargets.fromJson(value);
      default:
        throw const FormatException('Unknown native delivery fixture kind');
    }
    kinds.add(kind);
    roles.add(role);
  }
  if (kinds.length != 6 || roles.length != 2) {
    throw const FormatException(
      'Both original audiences and complete native contract coverage required',
    );
  }
  stdout.writeln(
    jsonEncode({
      'mode': fixture['mode'],
      'nativeHttpRecordsVerified': records.length,
      'contractKinds': kinds.length,
      'originalAudiences': roles.length,
      'physicalDeliveryVerified': false,
      'financialMovement': false,
      'providerSending': false,
    }),
  );
}
