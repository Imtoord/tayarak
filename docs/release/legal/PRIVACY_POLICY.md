# سياسة الخصوصية — طيارك | Privacy policy — Tayarak

> **مسودة للمراجعة القانونية (D8) — غير منشورة.**
> **DRAFT for counsel review (D8) — not published.**
>
> كتبها فريق الهندسة من السلوك المبني فعلًا في الكود وقرارات المالك المسجّلة في `docs/production/OWNER_DECISIONS.md` و`docs/production/PRIVACY.md`. هذا ليس رأيًا قانونيًا. كل ما بين [أقواس] ناقص ويجب أن يكمله المالك أو المحامي. النقاط المعلَّمة **⚖** يجب أن يؤكدها المحامي.
>
> Written by engineering from the behaviour built in the code and the owner's recorded decisions. Not legal advice. Everything in [brackets] is missing and must be filled by the owner or counsel. Points marked **⚖** need counsel's confirmation.

---

## النص العربي

### 1. من نحن
طيارك خدمة توصيل محلية تتيح للعميل الطلب من أكثر من محل في طلب واحد، ويكون الدفع نقدًا عند الاستلام. المسؤول عن معالجة البيانات (المتحكم) هو [الاسم القانوني للشركة، رقم السجل التجاري، العنوان]. للتواصل بشأن البيانات الشخصية: [البريد الإلكتروني] أو «الدعم» داخل التطبيق.

**⚖** يحدد المحامي هل يلزم ترخيص أو تصريح من مركز حماية البيانات الشخصية وفق القانون رقم 151 لسنة 2020 ولائحته التنفيذية، واسم مسؤول حماية البيانات إن لزم.

### 2. البيانات التي نجمعها

**كل المستخدمين:**
- الاسم ورقم الهاتف المحمول، وكلمة المرور (تُحفظ بطريقة لا يمكن استرجاعها: scrypt).
- من يدخل بحساب Google: الاسم والبريد ورقم تعريف حسابه عند Google، لفتح حسابه في طيارك فقط. لا نرى كلمة مرور Google.
- سجل تدقيق لكل إجراء مهم: من قام به ومتى، وجزء من عنوان الشبكة فقط (أول ثلاثة أجزاء من IPv4 أو أول 48 بت من IPv6، وليس العنوان الكامل) واسم المتصفح أو التطبيق. لا يتضمن نص الرسائل.
- رمز إشعارات الجهاز (رمز Firebase Cloud Messaging) إذا سمحت بالإشعارات، لإرسال إشعارات الطلبات الحقيقية.
- تقارير الأعطال إذا كانت مفعّلة في نسخة التطبيق: نوع الخطأ ومساره ونسخة التطبيق والنظام فقط، بعد حذف الأرقام والبيانات الشخصية منها.

**العملاء:**
- العناوين المحفوظة وإحداثياتها (من GPS الهاتف أو من دبوس على الخريطة، بحسب اختيارك).
- الطلبات: المحلات والمنتجات والمقاسات والإضافات المختارة، والمبالغ، وعنوان التسليم، وحالة الطلب، وطلبات الإلغاء والإرجاع.
- طلبات «اطلب أي حاجة»: نص الطلب، واسم المحل وموقعه إن حددته، وصورة فاتورة الشراء التي يلتقطها المندوب.
- طلبات «توصيل طرد»: عنوانا الاستلام والتسليم، واسم المستلم ورقم هاتفه (بيانات شخص آخر تقدّمها أنت، ويجب أن يكون لديك إذنه)، ووصف الطرد، وصور الطرد التي يلتقطها المندوب، وصور المشكلة التي تضيفها أنت عند البلاغ.
- المحادثات مع المندوب ومع المحل، وطلبات الدعم.
- التقييمات والتعليقات (حتى 500 حرف).
- عدّادات مجمّعة لخطوات الطلب (فتح محل، إضافة للسلة، فتح صفحة الدفع): تُحفظ أعدادًا لكل منطقة ويوم فقط، دون اسمك أو جهازك. لمنع العدّ المكرر في اليوم نفسه تُحفظ بصمة مشفّرة (SHA-256) بملح يومي عشوائي، ويُحذف الملح والبصمات في اليوم التالي.
- «شُفتها قريب»: آخر 10 منتجات فتحتها تُحفظ على هاتفك فقط ولا تُرسل إلينا، وتُمسح عند تسجيل الخروج.

**المندوبون:**
- نوع المركبة، وحالة الحساب، وصورة الوجه (يلتقطها الموظف عند التسجيل أو المندوب من التطبيق، وتُحذف منها بيانات الكاميرا والموقع).
- **الموقع الدقيق للهاتف أثناء تشغيل «الاستقبال» فقط**، مع إشعار ظاهر طوال الوقت. لا يُجمع الموقع والاستقبال مغلق، ولا يطلب التطبيق إذن الموقع في الخلفية.
- الحركات النقدية: ما دفعه المندوب للمحلات، وما استرده منها، وما حصّله من العملاء، والعمولة المستحقة والمدفوعة.
- صور فواتير «اطلب أي حاجة» وصور الطرود.
- مؤشرات الأداء (نسبة القبول، الالتزام بالوقت، متوسط التقييم). للمعلومية فقط.

**المحلات:**
- اسم المحل والفروع والعناوين والمواعيد، والمنتجات وصورها وأسعارها ومخزونها، والطلبات، والحركات النقدية مع المندوبين، وتقارير المبيعات.

**طلبات الانضمام** (لمن يطلب أن يصبح محلًا أو مندوبًا): الاسم والهاتف ونوع المحل أو المركبة وملاحظة.

### 3. لماذا نستخدمها
- تنفيذ الطلب: تسعير التوصيل على الطريق الفعلي، وتوزيع الطلب على مندوب قريب ومؤهل، وإظهار مكان المندوب للعميل أثناء التوصيل.
- المحاسبة: فصل قيمة البضاعة عن رسوم التوصيل وعن عمولة المنصة، وكشوف المندوبين والمحلات.
- الدعم وحل النزاعات والإرجاع.
- الأمان ومنع الاحتيال: حدود المحاولات، وسجل التدقيق، والتحقق بخطوتين للموظفين.
- تحسين الخدمة من أعداد مجمّعة لا تحدد هوية أحد.

**⚖** يحدد المحامي الأساس القانوني لكل غرض (العقد، الموافقة، الالتزام القانوني، المصلحة المشروعة) وفق القانون 151 لسنة 2020.

### 4. من يرى ماذا
- **المندوب** يرى عنوان التسليم بعد قبوله طلبك فقط، وطول مدة الطلب، ولا يرى رقم هاتفك في طلبات المحلات و«اطلب أي حاجة» (التواصل عبر المحادثة). في «توصيل طرد» فقط يرى المندوب رقمي الراسل والمستلم ليتصل بهما.
- **المحل** يرى طلبه هو فقط، دون رقم هاتفك.
- **العميل** يرى مكان المندوب الذي يحمل طلبه فقط أثناء التوصيل (موقع تقريبي مقرّب، ولا يُحفظ)، ويرى صورة وجه المندوب طوال مدة طلبه.
- **موظفو طيارك** في منطقتك يرون ما يحتاجونه لعملهم، وكل ما يفعلونه مسجّل. **يجوز لفريق الدعم الاطلاع على المحادثات** المرتبطة بالطلب لحل المشكلات ومنع الإساءة؛ يظهر هذا التنبيه في كل شاشة محادثة، وكل اطلاع مسجّل (دون نص الرسالة). **⚖** (قرار D7 يطلب تأكيد هذه الصياغة).
- **مقدمو خدمات يعملون لحسابنا:** الاستضافة [مزوّد الاستضافة وبلد الخوادم — قرار D1؛ خادم التجربة حاليًا في السويد، AWS eu-north-1]، وGoogle Firebase Cloud Messaging لتوصيل الإشعارات (يستلم رمز الجهاز وعنوان الإشعار ورقم الطلب فقط، دون نص محادثة أو مبلغ أو عنوان أو موقع)، و[Cloudflare R2 لصور المنتجات العامة فقط، إن فُعّل]. الخرائط والطرق تُحسب على خوادمنا؛ صور الخريطة (Protomaps) تمر عبر خادمنا فلا يصل عنوانك أو موقعك أو هويتك إلى مزوّد الخرائط.
- الدخول بحساب Google يتم عن طريق Google، وتعرف منه أنك دخلت على طيارك، ولا نرسل لها طلباتك أو رقمك أو موقعك.
- **لا نبيع بياناتك، ولا نشاركها مع معلنين، ولا توجد إعلانات في التطبيقات.**

**⚖** نقل البيانات إلى خوادم خارج مصر يحتاج رأي المحامي (تصريح نقل وفق القانون 151 لسنة 2020).

### 5. مدة الاحتفاظ (قرار المالك D7، 12 ديسمبر 2026)

| البيانات | المدة |
|---|---|
| موقع المندوب | 30 يومًا من تسجيله (يُمسح بعد خروج المندوب من الاستقبال) |
| المحادثات | 90 يومًا بعد انتهاء الطلب |
| طلبات الدعم | سنة بعد حلها |
| صور فواتير «اطلب أي حاجة» | 90 يومًا بعد التسليم أو الإلغاء؛ لا تُمسح أثناء نزاع أو طلب دعم مفتوح |
| صور الطرود | [المدة — لم تُحدد صراحة في D7؛ يقترح الفريق 90 يومًا مثل صور الفواتير]؛ لا تُمسح خلال مهلة البلاغ (72 ساعة) أو أثناء طلب دعم مفتوح |
| أكواد التحقق (مشفّرة) | 30 يومًا |
| إيصالات الطلبات التقنية (منع التكرار) | 90 يومًا |
| طلبات الانضمام المغلقة | سنة |
| تقارير الأعطال | 30 يومًا |
| رموز إشعارات الجهاز | تُحذف عند تسجيل الخروج أو حذف الحساب، أو بعد 90 يومًا دون استخدام |
| صورة وجه المندوب | حتى استبدالها أو رفضها أو حذف ملف المندوب |
| الطلبات والحركات النقدية وسجل التدقيق | تُحفظ للمحاسبة والمساءلة [المدة التي يحددها المحاسب والقانون]. بعد حذف الحساب لا تحمل اسمك أو رقمك |
| النسخ الاحتياطية | تبقى البيانات المحذوفة في النسخ القديمة حتى تدور [عدد النسخ المحتفظ بها] |

### 6. حقوقك
- تعديل اسمك ورقمك من «حسابي».
- **حذف حسابك** من التطبيق («حسابي» ← «امسح حسابي») أو من صفحة الويب [عنوان البوابة]/delete-account برقم الهاتف وكلمة المرور. نحذف اسمك ورقمك وعناوينك وسلتك ورموز إشعاراتك ونص تعليقاتك؛ وتبقى الطلبات والحركات النقدية مرتبطة برقم تعريف مستعار فقط. لا يمكن الحذف أثناء وجود طلب مفتوح، أو إذا كان المندوب يحمل نقدية أو عليه عمولة. المحلات والموظفون يطلبون الحذف من الإدارة.
- الاستفسار أو الشكوى: «الدعم» في التطبيق أو [البريد الإلكتروني]. **⚖** يحدد المحامي حقوق الاطلاع والتصحيح والاعتراض ومدة الرد وجهة الشكوى (مركز حماية البيانات الشخصية).

### 7. الأمان
الاتصال مشفّر دائمًا (HTTPS؛ نسخ الإصدار ترفض أي اتصال غير مشفر). كلمات المرور مخزنة بطريقة لا يمكن استرجاعها. جلسة التطبيق محفوظة في مخزن Android الآمن (Keystore) ولا تُنسخ في النسخ الاحتياطية للهاتف. دخول الموظفين بخطوتين. صور الفواتير والطرود ووجوه المندوبين خاصة ولا تُخزن مؤقتًا.

### 8. الأطفال
الخدمة ليست موجهة لمن هم دون [18] عامًا. **⚖** يحدد المحامي السن الأدنى (سن الرشد في القانون المدني المصري 21 عامًا).

### 9. التعديلات
نُخطرك بأي تغيير جوهري داخل التطبيق قبل سريانه. تاريخ آخر تحديث: [التاريخ].

---

## English mirror

### 1. Who we are
Tayarak is a local delivery service: a customer orders from several shops in one order and pays cash on delivery. The data controller is [company legal name, commercial registry number, address]. Contact about personal data: [email] or "Support" in the app.

**⚖** Counsel decides whether a licence or permit from the Personal Data Protection Centre is needed under Law No. 151 of 2020 and its executive regulations, and whether a data protection officer must be named.

### 2. What we collect

**Everyone:**
- Name, mobile number and password (stored so it cannot be recovered: scrypt).
- The email address of anyone who makes their own account in the app, for confirmation codes and password recovery.
- Anyone who signs in with Google: the name, email and their account ID at Google, only to open their Tayarak account. We never see the Google password.
- An audit log of important actions: who, when, a network prefix only (IPv4 /24 or IPv6 /48, never the full address) and the browser or app name. No message text.
- The device's push token (Firebase Cloud Messaging) if you allow notifications, to deliver real-order notices.
- Crash reports, if the build turns them on: error type, stack, app version and platform only, scrubbed of numbers and personal data.

**Customers:**
- Saved addresses and their coordinates (from the phone's GPS or a map pin, as you choose).
- Orders: shops, products, chosen sizes and add-ons, amounts, delivery address, status, cancellation and return requests.
- "Order anything" requests: the request text, the shop's name and pin if given, and the receipt photo the Rider takes.
- Parcels: pickup and drop-off addresses, the recipient's name and mobile (another person's data you provide; you need their permission), the parcel description, the Rider's photos of the parcel, and your problem photos when you report one.
- Chats with the Rider and the shop, and support requests.
- Ratings and comments (up to 500 characters).
- Aggregate counts of ordering steps (shop opened, added to cart, checkout opened): kept as numbers per region and day only, without your name or device. To avoid counting you twice in one day a SHA-256 hash with a random daily salt is kept; the salt and the hashes are deleted the next day.
- "Recently viewed": your last 10 products are kept on your phone only, never sent to us, and cleared at sign-out.

**Riders:**
- Vehicle type, account status, and a face photo (taken by staff at onboarding or by the Rider in the app, with camera and location metadata removed).
- **The phone's precise location only while "receiving orders" is on**, with a notification shown the whole time. Nothing is collected while it is off, and the app does not ask for background location permission.
- Cash movements: what the Rider paid shops, got back from them, collected from customers, and commission owed and paid.
- "Order anything" receipt photos and parcel photos.
- Performance indicators (acceptance, on-time, average rating), informational only.

**Shops:** shop name, branches, addresses, hours, products with pictures, prices and stock, orders, cash movements with Riders, sales reports.

**Join requests** (people asking to become a shop or a Rider): name, phone, shop or vehicle type, a note.

### 3. Why
- To fulfil orders: price delivery on the real road route, dispatch a nearby eligible Rider, and show the customer the Rider's position during delivery.
- Accounting: goods value, delivery fee and platform commission kept apart; Rider and shop statements.
- Support, disputes and returns.
- Security and fraud prevention: attempt limits, the audit log, two-step sign-in for staff.
- Improving the service from aggregate counts that identify no one.

**⚖** Counsel sets the legal basis for each purpose (contract, consent, legal obligation, legitimate interest) under Law 151 of 2020.

### 4. Who sees what
- **The Rider** sees the delivery address only after accepting your order, and only while it lasts; for shop orders and "order anything" the Rider does not see your phone number (you talk through chat). Only for parcels does the Rider see the sender's and recipient's numbers, to call them.
- **The shop** sees only its own order, without your phone number.
- **The customer** sees only the position of the Rider carrying their order, during delivery (rounded, not stored), and the Rider's face photo while the order lasts.
- **Tayarak staff** of your region see what their work needs, and everything they do is logged. **Support may read the chats of an order** to solve problems and stop abuse; every chat screen says so, and every view is logged (without the text). **⚖** (D7 asks counsel to confirm this wording).
- **Service providers working for us:** hosting [provider and server country — decision D1; staging is currently in Sweden, AWS eu-north-1], Google Firebase Cloud Messaging for delivering notices (it receives the device token, the notice title and the order number only, never chat text, amounts, addresses or positions), and [Cloudflare R2 for public product pictures only, if turned on]. Maps and routes are computed on our servers; map tiles (Protomaps) pass through our server, so your address, position and identity do not reach the map provider.
- Signing in with Google goes through Google, which learns that you signed in to Tayarak. We do not send it your orders, number or location.
- **We do not sell your data, do not share it with advertisers, and the apps show no ads.**

**⚖** Transfers to servers outside Egypt need counsel's view (a transfer permit under Law 151 of 2020).

### 5. How long we keep it (owner decision D7, 12 December 2026)

| Data | Period |
|---|---|
| Rider position | 30 days after it was taken (cleared once the Rider is offline) |
| Chats | 90 days after the order finished |
| Support requests | One year after resolution |
| "Order anything" receipt photos | 90 days after delivery or cancellation; never while disputed or while a support request is open |
| Parcel photos | [period — not named explicitly in D7; engineering suggests 90 days like receipts]; never inside the 72-hour report window or while a support request is open |
| Verification codes (hashed) | 30 days |
| Technical request receipts (idempotency) | 90 days |
| Closed join requests | One year |
| Crash reports | 30 days |
| Device push tokens | Deleted at sign-out or account deletion, or after 90 days unused |
| Rider face photo | Until replaced, refused, or the Rider profile is deleted |
| Orders, cash movements, audit log | Kept for accounting and accountability [period set by the accountant and the law]. After account deletion they carry no name or phone |
| Backups | Deleted data stays in older backups until they rotate out [number of backups kept] |

### 6. Your rights
- Edit your name and phone in "My account".
- **Delete your account** in the app ("My account" → "Delete my account") or on the web at [portal address]/delete-account with your phone and password. We delete your name, phone, addresses, cart, push tokens and review comments; orders and cash records stay under a pseudonymous ID only. Deletion is refused while an order is open, or while a Rider holds cash or owes commission. Shops and staff ask an administrator.
- Questions or complaints: "Support" in the app or [email]. **⚖** Counsel sets the rights of access, correction and objection, the answer time, and the authority to complain to (the Personal Data Protection Centre).

### 7. Security
Connections are always encrypted (HTTPS; release builds refuse anything else). Passwords cannot be recovered from storage. The app session is kept in Android's Keystore and is excluded from phone backups. Staff sign in with two steps. Receipt, parcel and Rider photos are private and never cached.

### 8. Children
The service is not for people under [18]. **⚖** Counsel sets the minimum age (the age of majority in the Egyptian Civil Code is 21).

### 9. Changes
We tell you in the app before any material change takes effect. Last updated: [date].
