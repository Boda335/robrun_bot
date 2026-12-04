# خطة نظام البيوت والتيمات (Discord Bot)

نظام من 4 أجزاء مترابطة: **Houses** و **Teams** و **Raiding** و **Selling**.
الاقتراح التقني (متوافق مع الستاك بتاعك): Node.js + Discord.js (Components V2) + MongoDB (Mongoose).

---

## 1. Houses (البيوت)

### الفكرة
اليوزر يسجل بيته عن طريق فورم/مودال، والبيانات تتخزن عشان تتستخدم في الـ Raiding.

### البيانات المطلوبة
| الحقل | النوع | ملاحظات |
|---|---|---|
| `district` | String | يختار من قائمة (Select Menu) |
| `settlementName` | String | اسم الـ Settlement |
| `settlementNumber` | Number | رقم الـ Settlement |
| `location` | String | مكان البيت |
| `screenshot` | String (URL) | **اختياري** |
| `ownerId` | String | Discord user id |

### Schema
```js
House {
  ownerId: String (unique),
  district: String,
  settlementName: String,
  settlementNumber: Number,
  location: String,
  screenshot: String | null,
  createdAt: Date
}
```

### الأوامر / التفاعل
- `/house register` → Select Menu لاختيار الـ District، بعدها Modal فيه (اسم الـ Settlement، رقم الـ Settlement، مكان البيت)، وخيار رفع Screenshot (Attachment option اختياري).
- `/house edit` → تعديل البيانات.
- `/house info [user]` → عرض بيانات البيت.

---

## 2. Teams (التيمات)

### الفكرة
- التيم مربوط بـ **Roles معينة** (تحدد مين يقدر يعمل/يعدل التيم).
- الاسم + الرقم: الرقم **تلقائي** (Auto-increment).
- **الفلوس (Money)** و **الغسيل (Laundering)** و **النباتات (Plants)** قيم **بتتعدل يدويًا** (Edit) لأننا مش عايزين نظام حسابات.
- فيه **Leaderboard** للتيمات بنظام **XP**.

### Schema
```js
Team {
  number: Number (auto-increment, unique),
  name: String,
  members: [String],          // Discord user ids
  money: Number,              // قيمة تتعدل يدويًا
  laundering: Number,         // قيمة تتعدل يدويًا
  plants: Number,             // قيمة تتعدل يدويًا
  xp: Number,                 // للـ Leaderboard
  createdBy: String,
  createdAt: Date
}

Counter { _id: "team", seq: Number }   // لتوليد الرقم التلقائي
```

### الأوامر
| الأمر | الوظيفة |
|---|---|
| `/team create name:` | ينشئ تيم بالاسم، والرقم يتولد تلقائي |
| `/team edit` | يفتح Panel فيه: إضافة ميمبر / حذف ميمبر / تعديل الاسم / تعديل Money / Laundering / Plants |
| `/team info [team]` | عرض بيانات التيم |
| `/team xp add/remove` | تعديل الـ XP (للإدارة) |
| `/team leaderboard` | ترتيب التيمات حسب الـ XP (مع صفحات) |

### الصلاحيات
- `create` / `edit`: متاحة لـ Roles معينة (تتخزن في config).
- Config: `teamManagerRoleIds: [String]`.

### Leaderboard
- الترتيب: `xp` تنازلي.
- العرض: Components V2 مع أزرار صفحات (Prev / Next).
- الـ Leaderboard هو المرجع للأولوية في نظام البيع (الجزء 4).

---

## 3. Raiding (الريد)

### الفكرة
اليوزر يضغط على زر في روم معين، البوت يعمل Mention لـ Role معين، يجيب بيانات صاحب البيت من `houses`، ويبعت تنبيه لكل أعضاء كل التيمات إن الشخص ده بيتريد.

### الـ Flow
1. رسالة ثابتة في روم معين فيها زر **"Raid"** (أو أمر `/raid`).
2. اليوزر يضغط الزر.
3. البوت يتحقق: هل اليوزر عنده بيت في `houses`؟ لو لأ → رسالة خطأ ephemeral.
4. البوت يجيب بيانات البيت (district, settlement, location, screenshot).
5. البوت يبعت في الروم رسالة فيها **Mention للـ Role** + بيانات البيت.
6. البوت يبعت **DM** لكل ميمبر في **كل التيمات**: "فلان بيتريد" + بيانات البيت.

### Config
```js
{
  raidChannelId: String,
  raidRoleId: String
}
```

### ملاحظات
- لازم Rate limit / تجميع الـ DMs (Queue بتأخير بسيط) عشان ما يحصلش Rate limit من Discord.
- التعامل مع اليوزرز اللي قافلين الـ DMs (try/catch وتجاهل).
- Cooldown على الزر لمنع الـ Spam.

---

## 4. Selling (البيع)

### الفكرة
ميمبر يعمل طلب بيع، الطلب يروح لروم معين، والأولوية حسب ترتيب التيم في الـ Leaderboard. الأدمن/المسؤول يختار اليوزرز المقبولين من Panel بصفحات، ويحدد ساعة البيع من Modal.

### الـ Flow
1. **الطلب:** الميمبر يعمل `/sell request` (أو زر) → يتبعت Request لروم معين (`sellRequestsChannelId`).
2. **الأولوية:** الطلبات تتعرض مرتبة حسب **ترتيب تيم الميمبر في الـ Leaderboard** (تيم رانكه أحسن = أولوية أعلى).
3. **الـ Panel:** أمر (مثلاً `/sell panel`) يرد بـ Panel (Components V2) فيه:
   - قائمة اليوزرز الطالبين مرتبة بالأولوية.
   - زرار **صفحات** (Prev / Next) للتنقل.
   - اختيار اليوزرز المقبولين (Select / Toggle) → يتحطوا في **Cache** (Map في الذاكرة، مفتاحها panel/message id).
   - زرار **Send**.
4. **Send:** يفتح **Modal** فيه حقل **الساعة** (مثلاً `20:30`).
5. بعد تأكيد الـ Modal:
   - البوت يبعت **DM** لكل يوزر مقبول: "طلبك اتقبل، البيعة الساعة كذا".
   - البوت يبعت في روم معين رسالة فيها **Mention** للمقبولين: "البيعة الفلانية الساعة كذا".
   - **الترتيب** في الرسالة حسب أولوية الـ Leaderboard.

### Schema
```js
SellRequest {
  userId: String,
  teamId: ObjectId,
  status: "pending" | "accepted" | "rejected" | "done",
  scheduledTime: String | null,
  createdAt: Date
}
```

### Cache
```js
selectionCache: Map<panelMessageId, {
  selectedUserIds: Set<String>,
  page: Number,
  expiresAt: Number          // يتنظف بعد مدة
}>
```

### Config
```js
{
  sellRequestsChannelId: String,
  sellAnnounceChannelId: String,
  sellManagerRoleIds: [String]
}
```

### ملاحظات
- الـ Cache في الذاكرة بس، فلو البوت اتعمله Restart الـ Panel بيتفتح من جديد (أو نخزنه في DB لو احتجنا).
- الـ Modal في Discord بيقبل Text Input بس، فالساعة هتتكتب نص ونعمل Validate للصيغة.

---

## 5. Config عام (`GuildConfig`)

```js
GuildConfig {
  guildId: String,
  teamManagerRoleIds: [String],
  raidChannelId: String,
  raidRoleId: String,
  sellRequestsChannelId: String,
  sellAnnounceChannelId: String,
  sellManagerRoleIds: [String],
  districts: [String]
}
```

أمر `/config` للإدارة لتظبيط كل ده.

---

## 6. هيكل المشروع المقترح

```
src/
├─ commands/
│  ├─ house.js
│  ├─ team.js
│  ├─ raid.js
│  ├─ sell.js
│  └─ config.js
├─ interactions/
│  ├─ buttons/
│  ├─ modals/
│  └─ selects/
├─ models/
│  ├─ House.js
│  ├─ Team.js
│  ├─ Counter.js
│  ├─ SellRequest.js
│  └─ GuildConfig.js
├─ services/
│  ├─ leaderboard.js     // حساب ترتيب التيمات والأولوية
│  ├─ notifier.js        // DM queue
│  └─ cache.js
└─ index.js
```

---

## 7. مراحل التنفيذ

1. **الأساس:** الـ Models + `GuildConfig` + أمر `/config`.
2. **Houses:** التسجيل / التعديل / العرض.
3. **Teams:** الإنشاء بالرقم التلقائي، الـ Edit Panel، الـ XP، الـ Leaderboard.
4. **Raiding:** الزر + الـ Mention + الـ DMs.
5. **Selling:** الطلب + الأولوية + الـ Panel بالصفحات + الـ Modal + الإشعارات.
6. **تحسينات:** Rate limiting، Logs، تنظيف الـ Cache، اختبار شامل.

---

## 8. أسئلة محتاجة تحديد

- الـ XP بتزيد إزاي؟ (يدوي من الإدارة ولا أحداث معينة؟)
- الـ Districts قائمة ثابتة ولا بتتعدل من الـ config؟
- اليوزر ممكن يبقى في أكتر من تيم؟ (ده بيأثر على الأولوية في البيع)
- الـ Raid: مين بيضغط الزر؟ الشخص اللي بيتريد نفسه ولا حد تاني بيبلغ عنه؟
- طلبات البيع: بتتعرض في الروم كرسائل منفصلة ولا بتتجمع في الـ Panel بس؟