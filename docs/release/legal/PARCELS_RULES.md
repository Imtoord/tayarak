# قواعد إرسال الطرود — طيارك | Parcel sending rules — Tayarak

> **مسودة للمراجعة القانونية (D8) — غير منشورة.**
> **DRAFT for counsel review (D8) — not published.**
>
> مبنية على `docs/production/PARCELS.md` وقواعد `parcelPolicy` نسخة `2026-12-11` في `apps/api/src/parcels/parcel-config.ts` (قرار المالك D17: اتباع قواعد Uber وDiDi وinDrive). الخدمة **مغلقة** حتى يحدد المالك منطقة في `PARCEL_REGIONS`. **⚖** صياغة المسؤولية («البضاعة غير مؤمّن عليها، وأقصى تعويض هو رسوم التوصيل») يجب أن يراجعها المحامي قبل الإطلاق (D17). أي تعديل في القواعد يحتاج نسخة جديدة من `parcelPolicy`، فيطلب التطبيق من الراسل الموافقة من جديد.
>
> Based on PARCELS.md and `parcelPolicy` version `2026-12-11` (owner decision D17). The service is **closed** until the owner names a region in `PARCEL_REGIONS`. **⚖** The liability wording must be read by counsel before launch. Changing a rule needs a new `parcelPolicy` version, which makes the app ask the sender to accept again.

---

## النص العربي

### 1. الخدمة
ترسل طردًا من عنوان إلى مستلم في عنوان آخر داخل منطقة مفتوحة. يستلمه مندوب منك ويسلّمه للمستلم مقابل كود من 4 أرقام. تُدفع رسوم التوصيل نقدًا، من الراسل عند الاستلام أو من المستلم عند التسليم، حسب اختيارك. **لا يحصّل المندوب ثمن البضاعة نيابة عنك.**

### 2. الأحجام والحدود
| الحجم | الوزن حتى | الحجم حتى |
|---|---|---|
| صغير | 3 كجم | 15 لترًا |
| متوسط | 10 كجم | 45 لترًا |
| كبير | 20 كجم | 100 لتر |

الدراجة والموتوسيكل يحملان 10 كجم كحد أقصى (ليس الحجم الكبير). **قيمة محتويات الطرد لا تزيد على 5,000 جنيه.**

### 3. الممنوعات
الأشخاص والحيوانات الحية؛ الأسلحة والذخيرة والسكاكين والمعدات العسكرية؛ المواد الخطرة (المتفجرات والألعاب النارية والغاز والمواد القابلة للاشتعال أو السامة)؛ المخدرات؛ الكحوليات والسجائر والسجائر الإلكترونية؛ الأدوية؛ النقود والعملات الأجنبية والشيكات والبطاقات البنكية وبطاقات الهدايا؛ الذهب والمجوهرات والأحجار والمعادن الثمينة؛ المستندات الرسمية الأصلية (جواز السفر، البطاقة، الرخصة)؛ الطعام سريع التلف (اللحوم النيئة، الألبان)؛ الأشياء القابلة للكسر بسهولة؛ أي شيء مخالف للقانون أو مسروق أو مقلد؛ المواد الإباحية؛ أجزاء أو منتجات الحيوانات المحمية.

### 4. التزامات الراسل
4.1 تغليف الطرد **مغلقًا بإحكام**، والتغليف مسؤوليتك.
4.2 تأكيد أن الطرد لا يحتوي على ممنوعات وأن قيمته لا تتجاوز 5,000 جنيه.
4.3 تقديم اسم المستلم ورقم هاتفه **بعد الحصول على إذنه**، ومشاركة كود التسليم معه (لا توجد رسائل SMS للمستلم).

### 5. حق المندوب في الرفض
قبل الاستلام يحق للمندوب رفض الطرد إذا كان ممنوعًا، أو غير مغلق، أو أكبر من المسموح، أو كان الراسل غير موجود. يُلغى الطرد **دون أي رسوم**.

### 6. التسليم والإرجاع
6.1 لا يُسلَّم الطرد إلا بكود المستلم. بعد 5 محاولات خاطئة يُقفل الكود حتى يفتحه الدعم.
6.2 إذا لم يستلم أحد الطرد، **يعيده المندوب للراسل مباشرة** (لا يُحتفظ به)، ويسلّمه بالكود نفسه، **ويدفع الراسل رسوم الإرجاع وتساوي رسوم التوصيل**. تظهر رسوم الإرجاع قبل تأكيد الطلب. إذا كان المستلم هو من سيدفع، يدفع الراسل الرحلتين.

### 7. الإلغاء
قبل الاستلام: مجانًا من التطبيق. بعد الاستلام: يُفتح طلب دعم، ويعود الطرد بخطوة الإرجاع إن لزم.

### 8. الفقد والتلف والمسؤولية
**البضاعة غير مؤمّن عليها.** عند الفقد أو التلف، **أقصى ما يُرد هو رسوم التوصيل**، بعد أن يراجع الدعم بلاغًا مقدمًا **خلال 72 ساعة** من التسليم أو الإرجاع (تالف، ناقص، لم يصل)، مع صور اختيارية للمشكلة (حتى 3). **⚖** [صياغة حدود المسؤولية ومدى صحتها وفق القانون المصري — يكتبها المحامي].

### 9. الصور
يمكن للمندوب تصوير الطرد عند الاستلام والتسليم والإرجاع (اختياري)، وتُحذف بيانات الكاميرا والموقع. يراها الراسل والمندوب الحامل للطرد وموظفو المنطقة. [مدة حفظها — راجع سياسة الخصوصية].

---

## English mirror

### 1. The service
You send a parcel from one address to a recipient at another, inside an open region. A Rider picks it up from you and hands it to the recipient against a 4-digit code. The delivery fee is paid in cash, by the sender at pickup or by the recipient at delivery, as you choose. **The Rider never collects the price of goods for you.**

### 2. Sizes and limits
| Size | Weight up to | Volume up to |
|---|---|---|
| Small | 3 kg | 15 litres |
| Medium | 10 kg | 45 litres |
| Large | 20 kg | 100 litres |

Bicycles and motorcycles carry at most 10 kg (never large). **The contents are worth at most 5,000 EGP.**

### 3. Prohibited
People or live animals; weapons, ammunition, knives or military equipment; dangerous goods (explosives, fireworks, gas, flammable or toxic materials); drugs; alcohol, cigarettes or e-cigarettes; medicines; cash, foreign currency, cheques, bank or gift cards; gold, jewellery, precious stones or metals; original official papers (passport, ID card, licence); food that spoils fast (raw meat, dairy); things that break easily; anything illegal, stolen or counterfeit; obscene material; parts or products of protected animals.

### 4. The sender's duties
4.1 Pack the parcel **securely sealed**; packaging is your responsibility.
4.2 Confirm it holds nothing prohibited and is worth at most 5,000 EGP.
4.3 Give the recipient's name and phone **with their permission**, and share the handover code with them (there is no SMS to the recipient).

### 5. The Rider may refuse
Before pickup the Rider may refuse a parcel that is prohibited, not sealed, too big, or when the sender is absent. The parcel is cancelled **at no cost**.

### 6. Handover and return
6.1 The parcel is handed over only against the recipient's code. After 5 wrong tries the code locks until support unlocks it.
6.2 If nobody takes it, **the Rider brings it straight back** (it is not held), hands it over against the same code, **and the sender pays a return fee equal to the delivery fee**. The return fee is shown before you order. If the recipient was to pay, the sender pays both trips.

### 7. Cancelling
Before pickup: free, in the app. After pickup: a support request opens; the parcel comes back through the return step if needed.

### 8. Loss, damage and liability
**Goods are not insured.** For loss or damage, **at most the delivery fee is given back**, after support reviews a report made **within 72 hours** of delivery or return (damaged, items missing, not received), with optional photos of the problem (up to 3). **⚖** [Liability wording and its validity under Egyptian law — counsel writes].

### 9. Photos
The Rider may photograph the parcel at pickup, handover and return (optional); camera and location metadata are removed. The sender, the Rider carrying the parcel and regional staff see them. [Keeping period — see the privacy policy].
