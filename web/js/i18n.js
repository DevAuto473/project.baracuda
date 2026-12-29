// English / Arabic strings and language switching (Arabic switches the page to right-to-left).
const STRINGS = {
  en: {
    title: 'Barracuda - play the engine',
    brand: 'BARRACUDA',
    desc: 'Play chess against Barracuda, a C++ engine with a self-trained NNUE, running entirely in your browser.',
    tag: 'C++20 chess engine · self-trained NNUE · runs in your browser',
    eloBadge: 'Elo ~{elo}', eloNone: 'Elo --', mate: 'M', speedFmt: '{n} knps', cpFmt: '{v} cp',
    eloTitle: 'Estimated strength of the published network',
    evalTitle: "Evaluation (White's point of view)",
    boardLabel: 'Chess board',
    game: 'Game', youPlay: 'You play', white: 'White', black: 'Black', random: 'Random',
    newGame: 'New game', undo: 'Undo', flip: 'Flip',
    engine: 'Engine', thinking: 'Thinking', depth: 'Depth', speed: 'Speed',
    network: 'Network', evaluation: 'Evaluation', trained: 'Trained', netStrength: 'Strength', updated: 'Updated',
    moves: 'Moves',
    footer: 'Runs entirely in your browser with WebAssembly — no server, no account. Engine source on GitHub.',
    idle: 'idle', thinkingNow: 'thinking…',
    loading: 'Loading engine…', engineThinking: 'Barracuda is thinking…',
    yourMove: 'Your move', inCheck: ' — you are in check',
    youWin: ' — you win!', engineWins: ' — Barracuda wins',
    engineError: 'Engine error: ', startError: 'Could not start the engine: ',
    netNnue: 'NNUE (neural network)', netClassic: 'Classical (hand-crafted)', notYet: 'not yet',
    trainedFmt: '{epochs} epochs, {m}M samples', eloFmt: '~{elo} Elo',
    promote: 'Promote to',
    styledNote: 'Strange move! The textbook move was {m}',
    style: 'Style', styleClassic: 'Classic', styleStrange: 'Strange', styleTal: 'Mikhail Tal', planTal: 'Tal: attack at any price', sacs: 'Sacrifices', talNote: 'Tal style! {m} gives up material for the attack', tricky: 'Tricky', brilliant: 'Brilliant',
    amount0: 'Off', amount1: 'A little', amount2: 'Normal', amount3: 'A lot',
    goal: 'Try to finish me with', goal0: 'Anything', goal1: 'Any fork', goal2: 'Fork on the queen', goal4: 'Discovered check',
    goal8: 'Discovered check + queen fork', goal16: 'Double check', goal64: 'Queen sacrifice',
    modeClassic: 'classic',
    brilliantNote: 'Brilliant! {m} is a sacrifice, and it works',
    trickyNote: 'Tricky! {m} is not the best move, but it is hard to answer',
    goalNote: 'Barracuda got what you asked for: {g}',
    tallyAll: 'all: {n}', tallyTitle: 'Brilliant and tricky moves by Barracuda: this game, then all your games in this browser',
    planClassic: 'Classic: the best move, no tricks', planAttack: 'All-out attack', planChanged: 'Changed: from its next move',
    copyPgn: 'Copy PGN', copied: 'Copied', copyPgnTitle: 'Copy the game to paste into any analysis board, such as Chess.com',
    readYou: 'Read you',
    mode: 'Mode', modeAttack: 'attack', modeDefence: 'defence',
    toAttack: 'Barracuda smells blood. Attack mode.',
    toDefence: 'Barracuda closes the gates. Defence mode… for now.',
    predHit: 'Barracuda saw {m} coming',
    predMiss: 'Barracuda expected {m}',
    trapSprung: 'Trap! {m} was exactly what Barracuda wanted',
    'reason.checkmate': 'checkmate', 'reason.stalemate': 'stalemate', 'reason.50-move rule': '50-move rule',
    'reason.insufficient material': 'insufficient material', 'reason.threefold repetition': 'threefold repetition',
    langButton: 'العربية',
    'viz.title': 'Neural network',
    'viz.thinking': 'Thinking: the network is evaluating positions from the line being analysed',
    'viz.idle': 'Network view of the current position',
    'viz.used': 'This network is playing for Barracuda.',
    'viz.notUsed': 'Visualisation only: Barracuda still plays with its classical evaluator until this network beats it in testing.',
    'viz.none': 'No network has been published yet, so this is only an illustration of the architecture.',
    'viz.l0': 'Input · pieces', 'viz.l1': 'Feature transformer', 'viz.l2': 'Hidden 1', 'viz.l3': 'Hidden 2', 'viz.l4': 'Output',
    'viz.sub0': '{n} active of 768', 'viz.sub1': '32 of 512 shown', 'viz.sub2': '32 neurons', 'viz.sub4': 'eval (White)',
    netClassicViz: 'Classical · network in training',
    'viz.s0': 'Input', 'viz.s1': 'Features', 'viz.s2': 'Hidden 1', 'viz.s3': 'Hidden 2', 'viz.s4': 'Output',
    'tab.game': 'Game', 'tab.net': 'Network', 'tab.moves': 'Moves',
    'thanks.title': 'Thank you!',
    'thanks.msg': 'Barracuda has been taught from the way you think, and your mind has become part of its neural network.',
    'thanks.plain': 'Thanks for playing!',
    'thanks.sent': 'Your game was saved anonymously (moves and result only) and will be used to train Barracuda.',
    'thanks.off': 'Sharing is switched off, so this game was not saved.',
    'thanks.show': 'Show the board',
    'share.label': 'Share my games anonymously so Barracuda can learn',
    install: 'Install the app', offlineReady: 'Ready to play offline',
    iosHint: 'To install: tap Share, then Add to Home Screen',
  },
  ar: {
    title: 'العب ضد باراكودا',
    brand: 'BARRACUDA',
    desc: 'مكتوب بالكامل بلغة c++ NNUE يعمل بدون انترت',
    tag: 'C++20',
    eloBadge: 'Elo ~{elo}', eloNone: 'Elo --', mate: 'M', speedFmt: '{n} knps', cpFmt: '{v} cp',
    eloTitle: 'القوة التقديرية للعقل',
    evalTitle: 'التقييم (من جهة الأبيض)',
    boardLabel: 'رقعة الشطرنج',
    game: 'اللعبة', youPlay: 'تلعب بـ', white: 'الأبيض', black: 'الأسود', random: 'عشوائي',
    newGame: 'لعبة جديدة', undo: 'تراجع', flip: 'اقلب الرقعة',
    engine: 'المحرك', thinking: 'التفكير', depth: 'العمق', speed: 'السرعة',
    network: 'الشبكة', evaluation: 'التقييم', trained: 'التدريب', netStrength: 'القوة التقديرية', updated: 'آخر تحديث',
    moves: 'النقلات',
    footer: 'يعمل بالكامل داخل متصفحك عبر WebAssembly — بلا خادم ولا حساب. شيفرة المحرك على GitHub',
    idle: 'خامل', thinkingNow: 'يفكّر…',
    loading: 'جارٍ تحميل باراكودا…', engineThinking: 'باراكودا يفكّر…',
    yourMove: 'دورك', inCheck: ' — ملكك في كش',
    youWin: ' — فزت!', engineWins: ' — فاز باراكودا',
    engineError: 'خطأ في العقل: ', startError: 'تعذّر تشغيل باراكودا: ',
    netNnue: 'NNUE (شبكة عصبية)', netClassic: 'كلاسيكي (مبرمج يدوياً)', notYet: 'لم يتدرب بعد',
    trainedFmt: '{epochs} دورة تدريب، {m} مليون عينة', eloFmt: '\u2066~{elo} Elo\u2069', // LRI..PDI keeps the number run left-to-right
    promote: 'الترقية إلى',
    styledNote: 'حركة غريبة! الحركة المعتادة كانت {m}',
    style: 'الأسلوب', styleClassic: 'كلاسيكي', styleStrange: 'غريب', styleTal: 'ميخائيل تال', planTal: 'تال: هجوم مهما كلّف', sacs: 'تضحيات', talNote: 'على طريقة تال! {m} يضحي عشان الهجوم', tricky: 'تريكي', brilliant: 'بريليانت',
    amount0: 'إيقاف', amount1: 'قليل', amount2: 'عادي', amount3: 'كثير',
    goal: 'حاول تنهيني بـ', goal0: 'أي شيء', goal1: 'أي فورك', goal2: 'فورك على الملكة', goal4: 'كش مكشوف',
    goal8: 'كش مكشوف + فورك على الملكة', goal16: 'كش مزدوج', goal64: 'تضحية بالملكة',
    modeClassic: 'كلاسيكي',
    brilliantNote: 'بريليانت! {m} تضحية محسوبة',
    trickyNote: 'تريكي! {m} مو أفضل حركة، لكن الرد عليها صعب',
    goalNote: 'باراكودا حقق طلبك: {g}',
    tallyAll: 'المجموع: {n}', tallyTitle: 'بريليانت وتريكي باراكودا: هذه المباراة، ثم كل مبارياتك في هذا المتصفح',
    planClassic: 'كلاسيكي: أفضل حركة بدون حيل', planAttack: 'هجوم شرس', planChanged: 'تم التغيير، من نقلته الجاية',
    copyPgn: 'انسخ المباراة', copied: 'تم النسخ', copyPgnTitle: 'انسخ المباراة والصقها في أي لوحة تحليل مثل chess.com',
    readYou: 'قرأ أفكارك',
    mode: 'الوضع', modeAttack: 'هجوم', modeDefence: 'دفاع',
    toAttack: 'باراكودا شمّ رائحة الدم. وضع الهجوم.',
    toDefence: 'باراكودا أغلق الأبواب. وضع الدفاع… مؤقتًا.',
    predHit: 'باراكودا توقّع حركتك {m}',
    predMiss: 'باراكودا توقّع {m}',
    trapSprung: 'فخ! {m} هي بالضبط ما أراده باراكودا',
    'reason.checkmate': 'كش مات', 'reason.stalemate': 'جمود (بات)', 'reason.50-move rule': 'قاعدة الخمسين نقلة',
    'reason.insufficient material': 'مواد غير كافية', 'reason.threefold repetition': 'تكرار ثلاثي',
    langButton: 'English',
    'viz.title': 'عقل باراكودا',
    'viz.thinking': 'يفكّر: العقل يقيم مواضع من الخط الذي يحلّله باراكودا',
    'viz.idle': 'عرض العقل للموضع الحالي',
    'viz.used': 'هذه الشبكة هي التي تلعب باسم باراكودا.',
    'viz.notUsed': 'باراكودا يقوم بدراستك ودراسة طريقة تفكيرك',
    'viz.none': 'رسم مبسط لطريقة تفكير باراكودا العقل اعقد بكثير',
    'viz.l0': 'المدخلات · القطع', 'viz.l1': 'محوّل الخصائص', 'viz.l2': 'مخفية 1', 'viz.l3': 'مخفية 2', 'viz.l4': 'المخرج',
    'viz.sub0': '{n} فعّالة من 768', 'viz.sub1': 'عرض 32 من 512', 'viz.sub2': '32 عصبوناً', 'viz.sub4': 'التقييم (الأبيض)',
    netClassicViz: 'كلاسيكي · العقل قيد التدريب',
    'viz.s0': 'المدخلات', 'viz.s1': 'الخصائص', 'viz.s2': 'مخفية 1', 'viz.s3': 'مخفية 2', 'viz.s4': 'المخرج',
    'tab.game': 'اللعبة', 'tab.net': 'الشبكة', 'tab.moves': 'النقلات',
    'thanks.title': 'أحسنت أيها البشري لقد قمت بالتعلم على طريقة تفكيرك والآن استطيع استنساخ عصبوناتك وإضافتها في دماغي ويمكنني ايضًا إنشاء نسخة منك',
    'thanks.msg': 'أنا ممتن',
    'thanks.plain': 'أحسنت',
    'thanks.sent': 'لقد قمت بالتعلم على طريقة تفكيرك والآن استطيع استنساخ عصبوناتك وإضافتها في دماغي ويمكنني ايضًا إنشاء نسخة منك',
    'thanks.off': 'المشاركة متوقفة، لذلك لم تُحفظ هذه المباراة.',
    'thanks.show': 'أظهر الرقعة',
    'share.label': 'شارك مبارياتي ليتعلّم منها باراكودا',
    install: 'ثبّت التطبيق', offlineReady: 'جاهز للعب بدون إنترنت',
    iosHint: 'للتثبيت: اضغط مشاركة ثم إضافة إلى الشاشة الرئيسية',
  },
};

let lang = 'en';
export const getLang = () => lang;
export const isRtl = () => lang === 'ar';

export function t(key, params) {
  let s = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

// Static text: elements carry data-i18n (text), data-i18n-title or data-i18n-label (attributes).
export function applyStatic() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('title');
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('desc'));
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.dataset.i18nLabel));
}

export function initLang() {
  let saved = null;
  try { saved = localStorage.getItem('barracuda-lang'); } catch (_) { /* storage unavailable */ }
  const guess = (navigator.language || 'en').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  lang = saved === 'ar' || saved === 'en' ? saved : guess;
  applyStatic();
}

export function setLang(next) {
  lang = next === 'ar' ? 'ar' : 'en';
  try { localStorage.setItem('barracuda-lang', lang); } catch (_) { /* ignore */ }
  applyStatic();
}
