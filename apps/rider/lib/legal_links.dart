import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:url_launcher/url_launcher.dart';

/// Privacy policy, terms and account deletion on the portal (roadmap F6g). Shown when the build names the portal:
///   --dart-define=LEGAL_BASE_URL=https://portal.example.eg/
const legalBase = String.fromEnvironment('LEGAL_BASE_URL');

List<Widget> legalLinks() {
  if (!legalBase.startsWith('https://')) return const [];
  final base = Uri.parse(legalBase.endsWith('/') ? legalBase : '$legalBase/');
  Widget link(IconData icon, String title, String path) => KitRow(
    icon: icon,
    title: title,
    onTap: () =>
        launchUrl(base.resolve(path), mode: LaunchMode.externalApplication),
  );
  return [
    link(Icons.privacy_tip_outlined, tr('سياسة الخصوصية'), 'privacy'),
    link(Icons.gavel_outlined, tr('الشروط'), 'terms'),
  ];
}
