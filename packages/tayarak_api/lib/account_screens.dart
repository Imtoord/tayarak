/// Sign-in, sign-up, recovery, activation and the person's own account,
/// shared by the customer and Rider apps.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:tayarak_api/email_account_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_api/l10n.dart';

String? _checkPhone(String? value) =>
    phoneNumber(value ?? '') == null ? tr('اكتب رقم زي 01012345678') : null;

/// The shortest password a person may choose in this app: 15, or 8 in the
/// customer app (owner decision D10). The server checks it again by role.
int newPasswordMinimum = 15;

/// Signing in only checks the shortest length any account may have.
String? _checkPassword(String? value) =>
    (value?.length ?? 0) >= 8 ? null : tr('كلمة المرور 8 حروف على الأقل');
String? _checkNewPassword(String? value) =>
    (value?.length ?? 0) >= newPasswordMinimum
    ? null
    : newPasswordMinimum >= 15
    ? tr('كلمة المرور لازم تكون 15 حرف على الأقل')
    : tr('كلمة المرور 8 حروف على الأقل');
String? _checkText(String? value) =>
    (value?.trim().isNotEmpty ?? false) ? null : tr('الخانة دي مطلوبة');

class PhoneField extends StatelessWidget {
  const PhoneField(this.controller, {super.key, this.label});
  final TextEditingController controller;
  final String? label;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    textDirection: TextDirection.ltr,
    keyboardType: TextInputType.phone,
    textInputAction: TextInputAction.next,
    autofillHints: const [AutofillHints.telephoneNumber],
    decoration: InputDecoration(
      labelText: label ?? tr('رقم الموبايل'),
      hintText: '01…',
    ),
    validator: _checkPhone,
  );
}

class PasswordField extends StatefulWidget {
  const PasswordField(
    this.controller, {
    super.key,
    this.label,
    this.fresh = false,
  });
  final TextEditingController controller;
  final String? label;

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
      labelText: widget.label ?? tr('كلمة المرور'),
      helperText: widget.fresh
          ? newPasswordMinimum >= 15
                ? tr('15 حرف أو أكتر. جملة من كام كلمة أسهل في الحفظ.')
                : tr('8 حروف أو أكتر، وبلاش أرقام ورا بعض زي 12345678.')
          : null,
      helperMaxLines: 2,
      suffixIcon: IconButton(
        tooltip: hidden ? tr('إظهار كلمة المرور') : tr('إخفاء كلمة المرور'),
        onPressed: () => setState(() => hidden = !hidden),
        icon: Icon(
          hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined,
        ),
      ),
    ),
    validator: widget.fresh ? _checkNewPassword : _checkPassword,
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
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget problem() =>
      error == null ? const SizedBox(height: 18) : Notice(error!);
  Widget action(String label, Future<void> Function() onPressed) =>
      FilledButton(
        onPressed: busy ? null : () => run(onPressed),
        child: Text(busy ? tr('ثواني…') : label),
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

  /// Both sign up and recover by email code (a Rider then waits for staff), or activate an account staff made. The phone
  /// code screens below stay for the day an SMS provider is connected.
  ///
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

  Future<void> open(AccountTask task) =>
      follow((_) => AccountTaskScreen(api: widget.api, task: task));

  Future<void> openEmail({required bool recovery}) =>
      follow(
        (_) => EmailAccountScreen(
          api: widget.api,
          recovery: recovery,
          rider: widget.role == 'RIDER',
        ),
      );

  Future<void> follow(WidgetBuilder screen) async {
    final done = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: screen),
    );
    if (!mounted || done == null) return;
    if (widget.api.authenticated) return widget.onSignedIn();
    if (done.isNotEmpty) phone.text = done;
    password.clear();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('تمام. سجّل دخولك بكلمة المرور الجديدة.'))),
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
              action(tr('تسجيل الدخول'), () async {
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
                  onPressed: busy ? null : () => openEmail(recovery: false),
                  child: Text(tr('حساب جديد')),
                ),
              if (widget.role == 'RIDER')
                OutlinedButton(
                  onPressed: busy ? null : () => openEmail(recovery: false),
                  child: Text(tr('حساب مندوب جديد')),
                ),
              const SizedBox(height: 10),
              // Staff, shops and Riders always; customers when support made the account for them (roadmap F5b).
              OutlinedButton(
                onPressed: busy ? null : () => open(AccountTask.activate),
                child: Text(tr('معايا كود تفعيل')),
              ),
              TextButton(
                onPressed: busy
                    ? null
                    : () => ['RIDER', 'CUSTOMER'].contains(widget.role)
                    ? openEmail(recovery: true)
                    : open(AccountTask.recover),
                child: Text(tr('نسيت كلمة المرور')),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

enum AccountTask {
  signUp,
  recover,
  activate;

  String get title => switch (this) {
    signUp => tr('حساب جديد'),
    recover => tr('نسيت كلمة المرور'),
    activate => tr('تفعيل الحساب'),
  };
  String get intro => switch (this) {
    signUp => tr('هنبعت لك كود على رقمك علشان نتأكد إنه بتاعك.'),
    recover => tr('هنبعت لك كود على الرقم المسجل في حسابك.'),
    activate => tr('اكتب الكود اللي أخدته من الإدارة.'),
  };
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
      decoration: InputDecoration(
        labelText: tr('كود التفعيل'),
        counterText: '',
      ),
      validator: _checkText,
    ),
    const SizedBox(height: 14),
    PasswordField(password, label: tr('كلمة المرور الجديدة'), fresh: true),
    problem(),
    action(tr('تفعيل الحساب'), () async {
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
    action(tr('إرسال الكود'), sendCode),
  ];
  List<Widget> codeStep() => [
    intro(tr('الكود 6 أرقام وصالح 5 دقايق.')),
    if (sent!.simulatedCode != null)
      Notice(
        tr('رسالة تجريبية: الكود {code}. مفيش SMS اتبعتت.', {
          'code': '\u2066${sent!.simulatedCode}\u2069',
        }),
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
      decoration: InputDecoration(labelText: tr('الكود'), counterText: ''),
      validator: (value) =>
          RegExp(r'^\d{6}$').hasMatch(value ?? '') ? null : tr('الكود 6 أرقام'),
    ),
    problem(),
    action(tr('تأكيد الكود'), () async {
      final value = await widget.api.verifyPhoneCode(sent!, code.text);
      if (mounted) setState(() => ticket = value);
    }),
    TextButton(
      onPressed: busy || wait > 0 ? null : () => run(sendCode, check: false),
      child: Text(
        wait > 0
            ? tr('كود جديد بعد {seconds} ثانية', {'seconds': wait})
            : tr('ابعت كود جديد'),
      ),
    ),
    TextButton(
      onPressed: busy ? null : () => setState(() => sent = null),
      child: Text(tr('تغيير الرقم')),
    ),
  ];
  List<Widget> lastStep() => [
    intro(
      widget.task == AccountTask.signUp
          ? tr('رقمك اتأكد. باقي اسمك وكلمة المرور.')
          : tr('رقمك اتأكد. بعد الحفظ هتخرج من كل الأجهزة.'),
    ),
    if (widget.task == AccountTask.signUp) ...[
      TextFormField(
        controller: name,
        textInputAction: TextInputAction.next,
        autofillHints: const [AutofillHints.name],
        maxLength: 80,
        decoration: InputDecoration(
          labelText: tr('اسمك'),
          helperText: tr('المحل والمندوب مش بيشوفوا رقمك.'),
          counterText: '',
        ),
        validator: _checkText,
      ),
      const SizedBox(height: 14),
    ],
    PasswordField(password, label: tr('كلمة المرور الجديدة'), fresh: true),
    problem(),
    action(
      widget.task == AccountTask.signUp
          ? tr('إنشاء الحساب')
          : tr('حفظ كلمة المرور'),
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
    appBar: AppBar(title: Text(tr('بيانات حسابي'))),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null)
          Notice(
            error!,
            action: OutlinedButton(
              onPressed: load,
              child: Text(tr('إعادة المحاولة')),
            ),
          ),
        if (view != null && current) ...[
          LinkTile(
            icon: Icons.person_outline,
            title: view!.name,
            subtitle: tr('تغيير الاسم'),
            onTap: busy ? null : () => edit(_Edit.name),
          ),
          LinkTile(
            icon: Icons.phone_outlined,
            title: '\u2066${view!.phone}\u2069',
            subtitle: tr('تغيير رقم الموبايل'),
            onTap: busy ? null : () => edit(_Edit.phone),
          ),
          LinkTile(
            icon: Icons.lock_outline,
            title: tr('كلمة المرور'),
            subtitle: tr('تغيير كلمة المرور'),
            onTap: busy ? null : () => edit(_Edit.password),
          ),
          if (view!.sessions > 1)
            LinkTile(
              icon: Icons.devices_outlined,
              title: tr('حسابك مفتوح على {count} أجهزة', {
                'count': view!.sessions,
              }),
              subtitle: tr('خروج من الأجهزة التانية'),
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
              title: tr('امسح حسابي'),
              subtitle: tr('اسمك ورقمك وعناوينك بيتمسحوا'),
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
        title: Text(tr('تمسح حسابك؟')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              tr(
                'اسمك ورقمك وعناوينك وسلتك هيتمسحوا ومش هتقدر تدخل تاني. الطلبات القديمة وحساباتها المالية بتفضل من غير اسمك علشان القانون والمحاسبة.',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: password,
              obscureText: true,
              decoration: InputDecoration(labelText: tr('كلمة المرور')),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(tr('رجوع')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: tayarakRed),
            onPressed: () => Navigator.pop(context, true),
            child: Text(tr('امسح الحساب نهائي')),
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
        {
          _Edit.name: tr('تغيير الاسم'),
          _Edit.phone: tr('تغيير رقم الموبايل'),
          _Edit.password: tr('تغيير كلمة المرور'),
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
                  decoration: InputDecoration(
                    labelText: tr('اسمك'),
                    counterText: '',
                  ),
                  validator: _checkText,
                ),
                problem(),
                action(tr('حفظ'), () async {
                  await widget.api.rename(name.text.trim());
                  finish(tr('الاسم اتغير.'));
                }),
              ],
              _Edit.password => [
                PasswordField(password, label: tr('كلمة المرور الحالية')),
                const SizedBox(height: 14),
                PasswordField(
                  next,
                  label: tr('كلمة المرور الجديدة'),
                  fresh: true,
                ),
                problem(),
                action(tr('حفظ'), () async {
                  await widget.api.changePassword(password.text, next.text);
                  finish(tr('كلمة المرور اتغيرت، والأجهزة التانية خرجت.'));
                }),
              ],
              _Edit.phone when sent == null => [
                PhoneField(phone, label: tr('الرقم الجديد')),
                const SizedBox(height: 14),
                PasswordField(password, label: tr('كلمة المرور الحالية')),
                problem(),
                action(tr('إرسال الكود'), () async {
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
                    tr('رسالة تجريبية: الكود {code}. مفيش SMS اتبعتت.', {
                      'code': '\u2066${sent!.simulatedCode}\u2069',
                    }),
                    tone: Tone.info,
                  ),
                TextFormField(
                  key: const ValueKey('code'),
                  controller: code,
                  autofocus: true,
                  textDirection: TextDirection.ltr,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  decoration: InputDecoration(
                    labelText: tr('الكود'),
                    counterText: '',
                  ),
                  validator: (value) => RegExp(r'^\d{6}$').hasMatch(value ?? '')
                      ? null
                      : tr('الكود 6 أرقام'),
                ),
                problem(),
                action(tr('تأكيد الرقم الجديد'), () async {
                  await widget.api.changePhone(
                    await widget.api.verifyPhoneCode(sent!, code.text),
                  );
                  finish(tr('الرقم اتغير. ادخل بيه المرة الجاية.'));
                }),
              ],
            },
          ),
        ),
      ],
    ),
  );
}
