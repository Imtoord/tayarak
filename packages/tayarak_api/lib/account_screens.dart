/// Sign-in, sign-up, recovery, activation and the person's own account,
/// shared by the customer and Rider apps.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

String? _checkPhone(String? value) =>
    phoneNumber(value ?? '') == null ? 'اكتب رقم زي 01012345678' : null;
String? _checkPassword(String? value) => (value?.length ?? 0) >= 15
    ? null
    : 'كلمة المرور لازم تكون 15 حرف على الأقل';
String? _checkText(String? value) =>
    (value?.trim().isNotEmpty ?? false) ? null : 'الخانة دي مطلوبة';

class PhoneField extends StatelessWidget {
  const PhoneField(this.controller, {super.key, this.label = 'رقم الموبايل'});
  final TextEditingController controller;
  final String label;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    textDirection: TextDirection.ltr,
    keyboardType: TextInputType.phone,
    textInputAction: TextInputAction.next,
    autofillHints: const [AutofillHints.telephoneNumber],
    decoration: InputDecoration(labelText: label, hintText: '01…'),
    validator: _checkPhone,
  );
}

class PasswordField extends StatefulWidget {
  const PasswordField(
    this.controller, {
    super.key,
    this.label = 'كلمة المرور',
    this.fresh = false,
  });
  final TextEditingController controller;
  final String label;

  /// A password being chosen now, rather than one typed to sign in.
  final bool fresh;
  @override
  State<PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<PasswordField> {
  bool hidden = true;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: widget.controller,
    obscureText: hidden,
    autocorrect: false,
    enableSuggestions: false,
    autofillHints: [
      widget.fresh ? AutofillHints.newPassword : AutofillHints.password,
    ],
    decoration: InputDecoration(
      labelText: widget.label,
      helperText: widget.fresh
          ? '15 حرف أو أكتر. جملة من كام كلمة أسهل في الحفظ.'
          : null,
      helperMaxLines: 2,
      suffixIcon: IconButton(
        tooltip: hidden ? 'إظهار كلمة المرور' : 'إخفاء كلمة المرور',
        onPressed: () => setState(() => hidden = !hidden),
        icon: Icon(
          hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined,
        ),
      ),
    ),
    validator: _checkPassword,
  );
}

/// Runs one step at a time and shows its problem above the button.
mixin _Step<T extends StatefulWidget> on State<T> {
  final form = GlobalKey<FormState>();
  bool busy = false;
  String? error;
  Future<void> run(Future<void> Function() action, {bool check = true}) async {
    if (busy || check && form.currentState?.validate() == false) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = 'حصلت مشكلة. جرّب تاني.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget problem() =>
      error == null ? const SizedBox(height: 18) : Notice(error!);
  Widget action(String label, Future<void> Function() onPressed) =>
      FilledButton(
        onPressed: busy ? null : () => run(onPressed),
        child: Text(busy ? 'ثواني…' : label),
      );
}

class SignInCard extends StatefulWidget {
  const SignInCard({
    super.key,
    required this.api,
    required this.role,
    required this.onSignedIn,
  });
  final TayarakApi api;

  /// CUSTOMER signs up here. A RIDER account is made by staff and activated.
  final String role;
  final Future<void> Function() onSignedIn;
  @override
  State<SignInCard> createState() => _SignInCardState();
}

class _SignInCardState extends State<SignInCard> with _Step {
  final phone = TextEditingController(), password = TextEditingController();
  @override
  void dispose() {
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> open(AccountTask task) async {
    final done = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => AccountTaskScreen(api: widget.api, task: task),
      ),
    );
    if (!mounted || done == null) return;
    if (widget.api.authenticated) return widget.onSignedIn();
    phone.text = done;
    password.clear();
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('تمام. سجّل دخولك بكلمة المرور الجديدة.')),
    );
  }

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(18),
      child: AutofillGroup(
        child: Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              PhoneField(phone),
              const SizedBox(height: 14),
              PasswordField(password),
              problem(),
              action('تسجيل الدخول', () async {
                await widget.api.login(
                  phoneNumber(phone.text)!,
                  password.text,
                  requiredRole: widget.role,
                );
                password.clear();
                phone.clear();
                await widget.onSignedIn();
              }),
              const SizedBox(height: 10),
              if (widget.role == 'CUSTOMER')
                OutlinedButton(
                  onPressed: busy ? null : () => open(AccountTask.signUp),
                  child: const Text('حساب جديد'),
                ),
              // Staff, shops and Riders always; customers when support made the account for them (roadmap F5b).
              OutlinedButton(
                onPressed: busy ? null : () => open(AccountTask.activate),
                child: const Text('معايا كود تفعيل'),
              ),
              TextButton(
                onPressed: busy ? null : () => open(AccountTask.recover),
                child: const Text('نسيت كلمة المرور'),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

enum AccountTask {
  signUp('حساب جديد', 'هنبعت لك كود على رقمك علشان نتأكد إنه بتاعك.'),
  recover('نسيت كلمة المرور', 'هنبعت لك كود على الرقم المسجل في حسابك.'),
  activate('تفعيل الحساب', 'اكتب الكود اللي أخدته من الإدارة.');

  const AccountTask(this.title, this.intro);
  final String title, intro;
}

/// Phone, then code, then the last details. Pops with the phone when it is done.
class AccountTaskScreen extends StatefulWidget {
  const AccountTaskScreen({super.key, required this.api, required this.task});
  final TayarakApi api;
  final AccountTask task;
  @override
  State<AccountTaskScreen> createState() => _AccountTaskScreenState();
}

class _AccountTaskScreenState extends State<AccountTaskScreen> with _Step {
  final phone = TextEditingController(),
      code = TextEditingController(),
      name = TextEditingController(),
      password = TextEditingController();
  PhoneCode? sent;
  String? ticket;
  Timer? clock;
  @override
  void dispose() {
    clock?.cancel();
    for (final field in [phone, code, name, password]) {
      field.dispose();
    }
    super.dispose();
  }

  int get wait => sent == null
      ? 0
      : sent!.resendAt.difference(serviceNow()).inSeconds.clamp(0, 60);
  Future<void> sendCode() async {
    final value = await widget.api.sendPhoneCode(
      widget.task == AccountTask.signUp
          ? CodePurpose.signUp
          : CodePurpose.recovery,
      phoneNumber(phone.text)!,
    );
    if (!mounted) return;
    setState(() {
      sent = value;
      code.clear();
    });
    clock?.cancel();
    clock = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted || wait == 0) timer.cancel();
      if (mounted) setState(() {});
    });
  }

  void finish() => Navigator.pop(context, phoneNumber(phone.text));
  int get step => ticket != null
      ? 2
      : sent != null
      ? 1
      : 0;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.task.title)),
    body: PageBody(
      children: [
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: widget.task == AccountTask.activate
                ? activation()
                : switch (step) {
                    0 => phoneStep(),
                    1 => codeStep(),
                    _ => lastStep(),
                  },
          ),
        ),
      ],
    ),
  );
  Widget intro(String value) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: Text(value, style: const TextStyle(color: tayarakMuted)),
  );
  List<Widget> activation() => [
    intro(widget.task.intro),
    PhoneField(phone),
    const SizedBox(height: 14),
    TextFormField(
      controller: code,
      textDirection: TextDirection.ltr,
      textCapitalization: TextCapitalization.characters,
      autocorrect: false,
      maxLength: 20,
      decoration: const InputDecoration(
        labelText: 'كود التفعيل',
        counterText: '',
      ),
      validator: _checkText,
    ),
    const SizedBox(height: 14),
    PasswordField(password, label: 'كلمة المرور الجديدة', fresh: true),
    problem(),
    action('تفعيل الحساب', () async {
      await widget.api.activateAccount(
        phoneNumber(phone.text)!,
        code.text.trim(),
        password.text,
      );
      if (mounted) finish();
    }),
  ];
  List<Widget> phoneStep() => [
    intro(widget.task.intro),
    PhoneField(phone),
    problem(),
    action('إرسال الكود', sendCode),
  ];
  List<Widget> codeStep() => [
    intro('الكود 6 أرقام وصالح 5 دقايق.'),
    if (sent!.simulatedCode != null)
      Notice(
        'رسالة تجريبية: الكود \u2066${sent!.simulatedCode}\u2069. مفيش SMS اتبعتت.',
        tone: Tone.info,
      ),
    TextFormField(
      key: const ValueKey('code'),
      controller: code,
      autofocus: true,
      textDirection: TextDirection.ltr,
      keyboardType: TextInputType.number,
      autofillHints: const [AutofillHints.oneTimeCode],
      maxLength: 6,
      decoration: const InputDecoration(labelText: 'الكود', counterText: ''),
      validator: (value) =>
          RegExp(r'^\d{6}$').hasMatch(value ?? '') ? null : 'الكود 6 أرقام',
    ),
    problem(),
    action('تأكيد الكود', () async {
      final value = await widget.api.verifyPhoneCode(sent!, code.text);
      if (mounted) setState(() => ticket = value);
    }),
    TextButton(
      onPressed: busy || wait > 0 ? null : () => run(sendCode, check: false),
      child: Text(wait > 0 ? 'كود جديد بعد $wait ثانية' : 'ابعت كود جديد'),
    ),
    TextButton(
      onPressed: busy ? null : () => setState(() => sent = null),
      child: const Text('تغيير الرقم'),
    ),
  ];
  List<Widget> lastStep() => [
    intro(
      widget.task == AccountTask.signUp
          ? 'رقمك اتأكد. باقي اسمك وكلمة المرور.'
          : 'رقمك اتأكد. بعد الحفظ هتخرج من كل الأجهزة.',
    ),
    if (widget.task == AccountTask.signUp) ...[
      TextFormField(
        controller: name,
        textInputAction: TextInputAction.next,
        autofillHints: const [AutofillHints.name],
        maxLength: 80,
        decoration: const InputDecoration(
          labelText: 'اسمك',
          helperText: 'المحل والمندوب مش بيشوفوا رقمك.',
          counterText: '',
        ),
        validator: _checkText,
      ),
      const SizedBox(height: 14),
    ],
    PasswordField(password, label: 'كلمة المرور الجديدة', fresh: true),
    problem(),
    action(
      widget.task == AccountTask.signUp ? 'إنشاء الحساب' : 'حفظ كلمة المرور',
      () async {
        if (widget.task == AccountTask.signUp) {
          await widget.api.signUp(ticket!, name.text.trim(), password.text);
        } else {
          await widget.api.recoverPassword(ticket!, password.text);
        }
        if (mounted) finish();
      },
    ),
  ];
}

/// The person's own name, phone, password and open devices.
class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> with _Step {
  AccountView? view;
  late final revision = widget.api.sessionRevision;
  bool get current =>
      widget.api.authenticated && widget.api.sessionRevision == revision;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => run(() async {
    final value = await widget.api.account();
    if (mounted && current) setState(() => view = value);
  }, check: false);
  Future<void> edit(_Edit edit) async {
    final message = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => _EditScreen(api: widget.api, edit: edit, view: view!),
      ),
    );
    if (!mounted || message == null) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
    await load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('بيانات حسابي')),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) const LinearProgressIndicator(semanticsLabel: 'جاري التحديث'),
        if (error != null)
          Notice(
            error!,
            action: OutlinedButton(
              onPressed: load,
              child: const Text('إعادة المحاولة'),
            ),
          ),
        if (view != null && current) ...[
          LinkTile(
            icon: Icons.person_outline,
            title: view!.name,
            subtitle: 'تغيير الاسم',
            onTap: busy ? null : () => edit(_Edit.name),
          ),
          LinkTile(
            icon: Icons.phone_outlined,
            title: '\u2066${view!.phone}\u2069',
            subtitle: 'تغيير رقم الموبايل',
            onTap: busy ? null : () => edit(_Edit.phone),
          ),
          LinkTile(
            icon: Icons.lock_outline,
            title: 'كلمة المرور',
            subtitle: 'تغيير كلمة المرور',
            onTap: busy ? null : () => edit(_Edit.password),
          ),
          if (view!.sessions > 1)
            LinkTile(
              icon: Icons.devices_outlined,
              title: 'حسابك مفتوح على ${view!.sessions} أجهزة',
              subtitle: 'خروج من الأجهزة التانية',
              onTap: busy
                  ? null
                  : () async {
                      await run(() async {
                        await widget.api.endOtherSessions();
                        view = await widget.api.account();
                      }, check: false);
                    },
            ),
          if (const ['CUSTOMER', 'RIDER'].contains(view!.role))
            LinkTile(
              icon: Icons.delete_forever_outlined,
              title: 'امسح حسابي',
              subtitle: 'اسمك ورقمك وعناوينك بيتمسحوا',
              onTap: busy ? null : () => deleteAccount(context),
            ),
        ],
      ],
    ),
  );
}

extension on _AccountScreenState {
  Future<void> deleteAccount(BuildContext context) async {
    final password = TextEditingController();
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('تمسح حسابك؟'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'اسمك ورقمك وعناوينك وسلتك هيتمسحوا ومش هتقدر تدخل تاني. الطلبات القديمة وحساباتها المالية بتفضل من غير اسمك علشان القانون والمحاسبة.',
            ),
            const SizedBox(height: 10),
            TextField(
              controller: password,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'كلمة المرور'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('رجوع'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: tayarakRed),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('امسح الحساب نهائي'),
          ),
        ],
      ),
    );
    final secret = password.text;
    password.dispose();
    if (agreed != true || secret.isEmpty || !context.mounted) return;
    await run(() async {
      await widget.api.deleteAccount(secret);
      if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    }, check: false);
  }
}

enum _Edit { name, phone, password }

class _EditScreen extends StatefulWidget {
  const _EditScreen({
    required this.api,
    required this.edit,
    required this.view,
  });
  final TayarakApi api;
  final _Edit edit;
  final AccountView view;
  @override
  State<_EditScreen> createState() => _EditScreenState();
}

class _EditScreenState extends State<_EditScreen> with _Step {
  late final name = TextEditingController(text: widget.view.name);
  final phone = TextEditingController(),
      password = TextEditingController(),
      next = TextEditingController(),
      code = TextEditingController();
  PhoneCode? sent;
  @override
  void dispose() {
    for (final field in [name, phone, password, next, code]) {
      field.dispose();
    }
    super.dispose();
  }

  void finish(String message) {
    if (mounted) Navigator.pop(context, message);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        const {
          _Edit.name: 'تغيير الاسم',
          _Edit.phone: 'تغيير رقم الموبايل',
          _Edit.password: 'تغيير كلمة المرور',
        }[widget.edit]!,
      ),
    ),
    body: PageBody(
      children: [
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: switch (widget.edit) {
              _Edit.name => [
                TextFormField(
                  controller: name,
                  maxLength: 80,
                  decoration: const InputDecoration(
                    labelText: 'اسمك',
                    counterText: '',
                  ),
                  validator: _checkText,
                ),
                problem(),
                action('حفظ', () async {
                  await widget.api.rename(name.text.trim());
                  finish('الاسم اتغير.');
                }),
              ],
              _Edit.password => [
                PasswordField(password, label: 'كلمة المرور الحالية'),
                const SizedBox(height: 14),
                PasswordField(next, label: 'كلمة المرور الجديدة', fresh: true),
                problem(),
                action('حفظ', () async {
                  await widget.api.changePassword(password.text, next.text);
                  finish('كلمة المرور اتغيرت، والأجهزة التانية خرجت.');
                }),
              ],
              _Edit.phone when sent == null => [
                PhoneField(phone, label: 'الرقم الجديد'),
                const SizedBox(height: 14),
                PasswordField(password, label: 'كلمة المرور الحالية'),
                problem(),
                action('إرسال الكود', () async {
                  final value = await widget.api.sendPhoneCode(
                    CodePurpose.phone,
                    phoneNumber(phone.text)!,
                    password: password.text,
                  );
                  if (mounted) setState(() => sent = value);
                }),
              ],
              _Edit.phone => [
                if (sent!.simulatedCode != null)
                  Notice(
                    'رسالة تجريبية: الكود \u2066${sent!.simulatedCode}\u2069. مفيش SMS اتبعتت.',
                    tone: Tone.info,
                  ),
                TextFormField(
                  key: const ValueKey('code'),
                  controller: code,
                  autofocus: true,
                  textDirection: TextDirection.ltr,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  decoration: const InputDecoration(
                    labelText: 'الكود',
                    counterText: '',
                  ),
                  validator: (value) => RegExp(r'^\d{6}$').hasMatch(value ?? '')
                      ? null
                      : 'الكود 6 أرقام',
                ),
                problem(),
                action('تأكيد الرقم الجديد', () async {
                  await widget.api.changePhone(
                    await widget.api.verifyPhoneCode(sent!, code.text),
                  );
                  finish('الرقم اتغير. ادخل بيه المرة الجاية.');
                }),
              ],
            },
          ),
        ),
      ],
    ),
  );
}
