// Reference catalog translations keyed by stable seed slugs. English names stay in seed.ts.
// Editorial content is a baseline, not a substitute for individual coaching.
type ExerciseCopy = {
  uk: { name: string; description: string; instructions: string };
  en: { description: string; instructions: string };
};

export const muscleGroupUkNames: Readonly<Record<string, string>> = {
  chest: "Грудні м'язи",
  lats: "Найширші м'язи спини",
  'upper-back': 'Верхня частина спини',
  'lower-back': 'Нижня частина спини',
  shoulders: 'Плечі',
  biceps: 'Біцепси',
  triceps: 'Трицепси',
  forearms: 'Передпліччя',
  abs: "М'язи живота",
  obliques: "Косі м'язи живота",
  quadriceps: 'Квадрицепси',
  hamstrings: 'Задня поверхня стегна',
  glutes: "Сідничні м'язи",
  calves: "Литкові м'язи",
  adductors: "Привідні м'язи стегна",
  abductors: "Відвідні м'язи стегна",
  'hip-flexors': 'Згиначі стегна',
  traps: "Трапецієподібні м'язи",
};

export const equipmentUkNames: Readonly<Record<string, string>> = {
  barbell: 'Штанга',
  dumbbell: 'Гантелі',
  'ez-bar': 'EZ-гриф',
  kettlebell: 'Гиря',
  'cable-machine': 'Блоковий тренажер',
  'smith-machine': 'Тренажер Сміта',
  'resistance-band': 'Еспандер',
  'pull-up-bar': 'Перекладина',
  'dip-station': 'Бруси',
  bench: 'Лава',
  'squat-rack': 'Стійка для присідань',
  'leg-press-machine': 'Тренажер для жиму ногами',
  'leg-extension-machine': 'Тренажер для розгинання ніг',
  'leg-curl-machine': 'Тренажер для згинання ніг',
  'lat-pulldown-machine': 'Тренажер для тяги верхнього блока',
  'chest-press-machine': 'Тренажер для жиму від грудей',
  'pec-deck-machine': 'Тренажер «метелик»',
  'calf-raise-machine': "Тренажер для литкових м'язів",
  'adductor-machine': 'Тренажер для зведення ніг',
  'abductor-machine': 'Тренажер для розведення ніг',
  treadmill: 'Бігова доріжка',
  'stationary-bike': 'Велотренажер',
  'rowing-machine': 'Гребний тренажер',
  'elliptical-machine': 'Еліптичний тренажер',
  'plyo-box': 'Пліометрична тумба',
  'ab-wheel': 'Ролик для преса',
  'exercise-mat': 'Килимок для вправ',
  bodyweight: 'Вага власного тіла',
};

export const exerciseCopy: Readonly<Record<string, ExerciseCopy>> = {
  'barbell-bench-press': {
    uk: {
      name: 'Жим штанги лежачи',
      description: "Горизонтальний жим штанги для грудних м'язів.",
      instructions:
        'Ляжте на горизонтальну лаву, контрольовано опустіть штангу до грудей і вичавіть її вгору.',
    },
    en: {
      description: 'Horizontal barbell press for the chest.',
      instructions:
        'Lie on a flat bench, lower the bar toward the chest under control, then press up.',
    },
  },
  'incline-barbell-bench-press': {
    uk: {
      name: 'Жим штанги на похилій лаві',
      description: 'Жим на похилій лаві з акцентом на верхню частину грудей.',
      instructions:
        'Установіть помірний нахил лави, опустіть штангу до верхньої частини грудей і вичавіть угору.',
    },
    en: {
      description: 'Incline press emphasizing the upper chest.',
      instructions: 'Set a modest incline, lower the bar toward the upper chest and press upward.',
    },
  },
  'dumbbell-bench-press': {
    uk: {
      name: 'Жим гантелей лежачи',
      description: 'Жим на горизонтальній лаві з окремими гантелями.',
      instructions: 'Опустіть обидві гантелі обабіч грудей і вичавіть угору без ривків.',
    },
    en: {
      description: 'Flat bench press with independent dumbbells.',
      instructions: 'Lower both dumbbells beside the chest and press upward without bouncing.',
    },
  },
  'incline-dumbbell-press': {
    uk: {
      name: 'Жим гантелей на похилій лаві',
      description: 'Жим гантелей на похилій лаві для верхньої частини грудей.',
      instructions:
        'Спираючись спиною на лаву, опустіть гантелі обабіч верхньої частини грудей і вичавіть угору.',
    },
    en: {
      description: 'Incline dumbbell press for the upper chest.',
      instructions:
        'Keep your back supported, lower the dumbbells beside the upper chest and press up.',
    },
  },
  'decline-barbell-bench-press': {
    uk: {
      name: "Жим штанги на лаві з від'ємним нахилом",
      description: "Жим штанги з від'ємним нахилом з акцентом на нижню частину грудей.",
      instructions:
        "Зафіксуйте ноги на лаві з від'ємним нахилом, опустіть штангу до нижньої частини грудей і вичавіть угору.",
    },
    en: {
      description: 'Decline barbell press emphasizing the lower chest.',
      instructions:
        'Secure your legs on the decline bench, lower the bar toward the lower chest and press up.',
    },
  },
  'dumbbell-fly': {
    uk: {
      name: 'Розведення гантелей лежачи',
      description: "Ізольована вправа для грудних м'язів на лаві.",
      instructions:
        'З трохи зігнутими ліктями розведіть руки до комфортної амплітуди та зведіть гантелі над грудьми.',
    },
    en: {
      description: 'Chest isolation exercise on a bench.',
      instructions:
        'With slightly bent elbows, open your arms to a comfortable range and bring the dumbbells together above the chest.',
    },
  },
  'cable-chest-fly': {
    uk: {
      name: 'Зведення рук у кросовері',
      description: "Вправа для грудних м'язів у кросовері з постійним опором.",
      instructions:
        "Стійко станьте, зведіть руків'я перед грудьми та повільно поверніться у вихідне положення.",
    },
    en: {
      description: 'Cable chest exercise with continuous resistance.',
      instructions:
        'Stand steadily, bring the handles together in front of your chest and return slowly.',
    },
  },
  'push-up': {
    uk: {
      name: 'Віджимання від підлоги',
      description: 'Горизонтальна жимова вправа з вагою власного тіла.',
      instructions:
        'Утримуйте тіло на одній лінії, зігніть лікті, опускаючи груди, і відштовхніться вгору.',
    },
    en: {
      description: 'Bodyweight horizontal pressing exercise.',
      instructions: 'Keep your body aligned, bend your elbows to lower the chest and push back up.',
    },
  },
  'chest-press-machine': {
    uk: {
      name: 'Жим від грудей у тренажері',
      description: 'Жим від грудей із заданою траєкторією тренажера.',
      instructions:
        "Відрегулюйте сидіння, щоб руків'я були на рівні грудей, вичавіть їх уперед і контрольовано поверніть.",
    },
    en: {
      description: 'Machine-guided chest press.',
      instructions:
        'Adjust the seat so the handles align with your chest, press forward and return under control.',
    },
  },
  'pec-deck': {
    uk: {
      name: 'Зведення рук у тренажері «метелик»',
      description: "Зведення рук сидячи у тренажері для грудних м'язів.",
      instructions:
        "Відрегулюйте сидіння, зведіть руків'я або упори перед собою та повільно розведіть руки.",
    },
    en: {
      description: 'Seated machine fly for the chest.',
      instructions:
        'Adjust the seat, bring the handles or pads together in front and slowly reopen your arms.',
    },
  },
  'pull-up': {
    uk: {
      name: 'Підтягування прямим хватом',
      description: 'Вертикальна тягова вправа з вагою власного тіла.',
      instructions:
        'Повисніть прямим хватом, підтягніть груди до перекладини та контрольовано опустіться.',
    },
    en: {
      description: 'Vertical bodyweight pulling exercise.',
      instructions:
        'Hang with an overhand grip, pull your chest upward toward the bar and lower under control.',
    },
  },
  'chin-up': {
    uk: {
      name: 'Підтягування зворотним хватом',
      description: 'Вертикальна тяга зі зворотним хватом.',
      instructions:
        'Візьміться за перекладину долонями до себе, підтягніться без розгойдування й повільно опустіться.',
    },
    en: {
      description: 'Vertical pull using an underhand grip.',
      instructions:
        'Grip the bar with palms facing you, pull upward without swinging and lower slowly.',
    },
  },
  'lat-pulldown': {
    uk: {
      name: 'Тяга верхнього блока до грудей',
      description: "Вертикальна тяга блока для м'язів спини.",
      instructions:
        "Зафіксуйте стегна, потягніть руків'я до верхньої частини грудей і контрольовано поверніть угору.",
    },
    en: {
      description: 'Cable vertical pull for the back.',
      instructions:
        'Secure your thighs, pull the bar toward the upper chest and return overhead under control.',
    },
  },
  'seated-cable-row': {
    uk: {
      name: 'Горизонтальна тяга блока сидячи',
      description: 'Горизонтальна тяга блока в положенні сидячи.',
      instructions: "Сядьте рівно, потягніть руків'я до тулуба та випряміть руки без ривків.",
    },
    en: {
      description: 'Seated horizontal cable pull.',
      instructions:
        'Sit upright, pull the handle toward your torso, then extend your arms without jerking.',
    },
  },
  'bent-over-barbell-row': {
    uk: {
      name: 'Тяга штанги в нахилі',
      description: 'Горизонтальна тяга штанги в нахилі.',
      instructions:
        'Нахиліться в кульшових суглобах зі стабільною спиною, потягніть штангу до тулуба й опустіть.',
    },
    en: {
      description: 'Bent-over horizontal pull with a barbell.',
      instructions:
        'Hinge at the hips with a stable back, pull the bar toward the torso and lower it.',
    },
  },
  'one-arm-dumbbell-row': {
    uk: {
      name: 'Тяга гантелі однією рукою',
      description: 'Одностороння тяга гантелі для спини.',
      instructions: 'Обіпріться вільною рукою, потягніть гантель до стегна та повільно опустіть.',
    },
    en: {
      description: 'Unilateral dumbbell row.',
      instructions:
        'Support your free hand, pull the dumbbell toward your hip and lower it slowly.',
    },
  },
  'chest-supported-row': {
    uk: {
      name: 'Тяга з опорою грудьми',
      description: 'Горизонтальна тяга з опорою грудьми.',
      instructions:
        'Утримуйте груди на опорі, відведіть лікті назад і контрольовано поверніть руки.',
    },
    en: {
      description: 'Horizontal pull with the chest supported.',
      instructions:
        'Keep your chest against the support, draw the elbows back and return under control.',
    },
  },
  't-bar-row': {
    uk: {
      name: 'Тяга Т-грифа',
      description: 'Горизонтальна тяга з використанням Т-грифа.',
      instructions: "Стійко станьте, потягніть руків'я до тулуба та опустіть без розгойдування.",
    },
    en: {
      description: 'Horizontal rowing movement using a T-bar.',
      instructions:
        'Set a stable stance, pull the handle toward the torso and lower without swinging.',
    },
  },
  'straight-arm-pulldown': {
    uk: {
      name: 'Тяга верхнього блока прямими руками',
      description: "Тяга блока з акцентом на найширші м'язи спини.",
      instructions:
        "З трохи зігнутими ліктями потягніть руків'я до стегон і повільно поверніть угору.",
    },
    en: {
      description: 'Cable pull emphasizing the lats.',
      instructions:
        'With elbows slightly bent, sweep the handle toward your thighs and return slowly.',
    },
  },
  'back-extension': {
    uk: {
      name: 'Гіперекстензія',
      description: 'Розгинання в кульшових суглобах на спеціальній лаві.',
      instructions:
        'Зафіксувавши стегна, нахиліться вперед і підніміть тулуб до однієї лінії з ногами.',
    },
    en: {
      description: 'Hip extension on a supported bench.',
      instructions:
        'With hips supported, hinge forward and raise the torso until aligned with your legs.',
    },
  },
  'barbell-overhead-press': {
    uk: {
      name: 'Жим штанги над головою',
      description: 'Вертикальний жим штанги для плечей.',
      instructions:
        'Утримуйте штангу на рівні плечей, вичавіть її над головою зі стабільним тулубом і повільно опустіть.',
    },
    en: {
      description: 'Vertical barbell press for the shoulders.',
      instructions:
        'Hold the bar near shoulder level, press overhead with a stable trunk and lower slowly.',
    },
  },
  'dumbbell-shoulder-press': {
    uk: {
      name: 'Жим гантелей над головою',
      description: 'Вертикальний жим гантелей для плечей.',
      instructions:
        'Почніть із гантелями біля плечей, вичавіть над головою та контрольовано опустіть.',
    },
    en: {
      description: 'Vertical dumbbell press for the shoulders.',
      instructions:
        'Start with dumbbells near the shoulders, press overhead and return under control.',
    },
  },
  'arnold-press': {
    uk: {
      name: 'Жим Арнольда',
      description: 'Жим гантелей для плечей із контрольованим обертанням рук.',
      instructions:
        'Почніть із долонями до себе, розвертайте руки під час жиму вгору та виконайте зворотний рух.',
    },
    en: {
      description: 'Dumbbell shoulder press with controlled arm rotation.',
      instructions:
        'Start with palms facing you, rotate the arms as you press overhead and reverse the movement.',
    },
  },
  'dumbbell-lateral-raise': {
    uk: {
      name: 'Розведення гантелей у сторони',
      description: 'Відведення рук у плечових суглобах із гантелями.',
      instructions:
        'З трохи зігнутими ліктями підніміть гантелі в сторони приблизно до рівня плечей і опустіть.',
    },
    en: {
      description: 'Shoulder abduction with dumbbells.',
      instructions:
        'Raise the dumbbells to the sides toward shoulder height with soft elbows, then lower.',
    },
  },
  'cable-lateral-raise': {
    uk: {
      name: 'Відведення руки в сторону на блоці',
      description: 'Відведення руки в плечовому суглобі на блоці.',
      instructions:
        "Підніміть руків'я блока в сторону зі стабільним тулубом і контрольовано опустіть.",
    },
    en: {
      description: 'Cable shoulder abduction.',
      instructions:
        'Raise the cable handle to the side with a stable trunk and lower under control.',
    },
  },
  'dumbbell-front-raise': {
    uk: {
      name: 'Підйом гантелей перед собою',
      description: 'Згинання в плечових суглобах із гантелями.',
      instructions:
        'Підніміть гантелі перед собою приблизно до рівня плечей без розгойдування й повільно опустіть.',
    },
    en: {
      description: 'Dumbbell shoulder flexion exercise.',
      instructions:
        'Lift the dumbbells forward toward shoulder height without swinging and lower slowly.',
    },
  },
  'reverse-dumbbell-fly': {
    uk: {
      name: 'Розведення гантелей у нахилі',
      description: 'Вправа для задньої частини плечей із гантелями.',
      instructions:
        'Нахиліться вперед, підніміть руки в сторони з трохи зігнутими ліктями й опустіть.',
    },
    en: {
      description: 'Rear shoulder exercise with dumbbells.',
      instructions: 'Hinge forward, raise your arms to the sides with soft elbows and lower them.',
    },
  },
  'face-pull': {
    uk: {
      name: 'Тяга каната до обличчя',
      description: 'Тяга блока для задньої частини плечей і верху спини.',
      instructions:
        'Потягніть канат до обличчя, спрямовуючи лікті в сторони, та повільно випряміть руки.',
    },
    en: {
      description: 'Cable pull for the rear shoulders and upper back.',
      instructions: 'Pull the rope toward your face with elbows out, then extend your arms slowly.',
    },
  },
  'barbell-upright-row': {
    uk: {
      name: 'Вертикальна тяга штанги до грудей',
      description: 'Тягова вправа зі штангою для плечей і верху спини.',
      instructions:
        'Підніміть штангу близько до тіла в комфортній амплітуді й опустіть без ривків.',
    },
    en: {
      description: 'Barbell pulling exercise for shoulders and upper back.',
      instructions:
        'Raise the bar close to your body within a comfortable range and lower without jerking.',
    },
  },
  'barbell-biceps-curl': {
    uk: {
      name: 'Згинання рук зі штангою на біцепс',
      description: 'Згинання рук у ліктях стоячи зі штангою.',
      instructions: 'Утримуйте лікті біля тулуба, зігніть руки зі штангою та повільно опустіть її.',
    },
    en: {
      description: 'Standing elbow flexion with a barbell.',
      instructions: 'Keep elbows near your sides, curl the bar upward and lower it slowly.',
    },
  },
  'ez-bar-curl': {
    uk: {
      name: 'Згинання рук з EZ-грифом',
      description: 'Згинання рук у ліктях із вигнутим грифом.',
      instructions:
        'Візьміться за вигнуті ділянки грифа, зігніть руки без розгойдування та контрольовано опустіть.',
    },
    en: {
      description: 'Elbow flexion using an angled bar.',
      instructions: 'Hold the angled grip, curl the bar without rocking and lower under control.',
    },
  },
  'dumbbell-biceps-curl': {
    uk: {
      name: 'Згинання рук із гантелями на біцепс',
      description: 'Згинання рук у ліктях із гантелями.',
      instructions: 'Зігніть руки з гантелями, утримуючи плечі нерухомими, та повільно опустіть.',
    },
    en: {
      description: 'Dumbbell elbow flexion exercise.',
      instructions: 'Curl the dumbbells while keeping upper arms steady, then lower slowly.',
    },
  },
  'hammer-curl': {
    uk: {
      name: 'Молоткові згинання рук',
      description: 'Згинання рук із гантелями нейтральним хватом.',
      instructions:
        'Утримуйте долоні одна до одної, зігніть лікті та контрольовано опустіть гантелі.',
    },
    en: {
      description: 'Dumbbell curl with a neutral grip.',
      instructions:
        'Keep palms facing each other, bend your elbows and lower the dumbbells under control.',
    },
  },
  'incline-dumbbell-curl': {
    uk: {
      name: 'Згинання рук із гантелями на похилій лаві',
      description: 'Згинання рук із гантелями сидячи на похилій лаві.',
      instructions:
        'Спираючись спиною на лаву, утримуйте плечі нерухомими під час згинання та опускання гантелей.',
    },
    en: {
      description: 'Incline seated dumbbell curl.',
      instructions:
        'Keep your back supported and upper arms steady as you curl and lower the dumbbells.',
    },
  },
  'cable-biceps-curl': {
    uk: {
      name: 'Згинання рук на нижньому блоці',
      description: 'Згинання рук у ліктях на блоці для біцепсів.',
      instructions:
        "Підтягніть руків'я нижнього блока до грудей із нерухомими ліктями та повільно опустіть.",
    },
    en: {
      description: 'Cable elbow flexion for the biceps.',
      instructions:
        'Curl the lower cable handle toward your chest with elbows steady and return slowly.',
    },
  },
  'cable-triceps-pushdown': {
    uk: {
      name: 'Розгинання рук на верхньому блоці',
      description: 'Розгинання рук у ліктях на блоці для трицепсів.',
      instructions:
        "Утримуйте лікті біля тулуба, натисніть руків'я вниз і контрольовано поверніть.",
    },
    en: {
      description: 'Cable elbow extension for the triceps.',
      instructions:
        'Keep elbows near the torso, press the handle down and let it return under control.',
    },
  },
  'overhead-cable-triceps-extension': {
    uk: {
      name: 'Розгинання рук над головою на блоці',
      description: 'Розгинання рук у ліктях над головою на блоці.',
      instructions:
        'Утримуйте плечі нерухомими біля голови, випряміть лікті й повільно поверніться.',
    },
    en: {
      description: 'Overhead cable elbow extension.',
      instructions:
        'Keep your upper arms steady near your head, extend the elbows and return slowly.',
    },
  },
  'lying-triceps-extension': {
    uk: {
      name: 'Французький жим лежачи',
      description: 'Розгинання рук у ліктях лежачи для трицепсів.',
      instructions:
        'Ляжте на лаву, зігніть лікті, опускаючи вагу поблизу голови, та випряміть руки.',
    },
    en: {
      description: 'Lying elbow extension for the triceps.',
      instructions:
        'Lie on a bench, bend the elbows to lower the weight near your head and extend them.',
    },
  },
  'close-grip-bench-press': {
    uk: {
      name: 'Жим штанги лежачи вузьким хватом',
      description: 'Горизонтальний жим штанги вузьким хватом.',
      instructions:
        'Візьміть штангу комфортним хватом вужче звичайного, опустіть до грудей і вичавіть угору.',
    },
    en: {
      description: 'Horizontal press with a narrower grip.',
      instructions:
        'Grip the bar comfortably narrower than usual, lower it toward the chest and press up.',
    },
  },
  'bench-dip': {
    uk: {
      name: 'Зворотні віджимання від лави',
      description: 'Жимова вправа з вагою власного тіла та лавою.',
      instructions:
        'Поставте долоні на край лави, зігніть лікті в комфортній амплітуді та відштовхніться вгору.',
    },
    en: {
      description: 'Bodyweight pressing movement using a bench.',
      instructions:
        'Place hands on the bench edge, bend the elbows within a comfortable range and push up.',
    },
  },
  'barbell-back-squat': {
    uk: {
      name: 'Присідання зі штангою на спині',
      description: 'Присідання з навантаженням на верхній частині спини.',
      instructions:
        'Стабілізуйте тулуб, зігніть ноги в кульшових і колінних суглобах до контрольованої глибини та встаньте.',
    },
    en: {
      description: 'Loaded squat with the bar on the upper back.',
      instructions:
        'Brace your trunk, bend hips and knees to a controlled depth and stand back up.',
    },
  },
  'barbell-front-squat': {
    uk: {
      name: 'Фронтальні присідання зі штангою',
      description: 'Присідання зі штангою на передній частині плечей.',
      instructions:
        'Утримуйте штангу спереду на плечах, присядьте зі стабільним тулубом і встаньте.',
    },
    en: {
      description: 'Loaded squat with the bar supported at the front of the shoulders.',
      instructions: 'Keep the bar supported in front, squat with a stable torso and stand up.',
    },
  },
  'goblet-squat': {
    uk: {
      name: 'Присідання з гантеллю перед грудьми',
      description: 'Присідання з вагою перед грудьми.',
      instructions: 'Утримуйте вагу біля грудей, присядьте між ногами та плавно встаньте.',
    },
    en: {
      description: 'Squat holding a weight in front of the chest.',
      instructions:
        'Hold the weight close to your chest, squat between your legs and stand up steadily.',
    },
  },
  'leg-press': {
    uk: {
      name: 'Жим ногами в тренажері',
      description: 'Жим ногами із заданою траєкторією тренажера.',
      instructions:
        'Утримуйте таз і спину на опорі, опустіть платформу, згинаючи коліна, та вичавіть її від себе.',
    },
    en: {
      description: 'Machine-guided lower-body press.',
      instructions:
        'Keep your hips and back supported, lower the platform by bending your knees and press away.',
    },
  },
  'leg-extension': {
    uk: {
      name: 'Розгинання ніг у тренажері',
      description: 'Розгинання ніг у колінах сидячи для квадрицепсів.',
      instructions:
        'Відрегулюйте тренажер, плавно випряміть коліна та контрольовано опустіть валик.',
    },
    en: {
      description: 'Seated knee extension for the quadriceps.',
      instructions:
        'Adjust the machine, straighten your knees smoothly and lower the pad under control.',
    },
  },
  'romanian-deadlift': {
    uk: {
      name: 'Румунська станова тяга',
      description: 'Вправа з нахилом у кульшових суглобах з акцентом на задню поверхню стегон.',
      instructions:
        'З трохи зігнутими колінами відведіть таз назад, опустіть штангу близько до ніг і випряміться.',
    },
    en: {
      description: 'Hip-hinge exercise emphasizing the posterior thighs.',
      instructions:
        'With soft knees, move your hips back and lower the bar close to your legs, then stand tall.',
    },
  },
  'conventional-deadlift': {
    uk: {
      name: 'Класична станова тяга',
      description: 'Підйом штанги з підлоги в класичній стійці.',
      instructions:
        'Займіть стійку й візьміть гриф, стабілізуйте тулуб, підніміть штангу близько до тіла та контрольовано опустіть.',
    },
    en: {
      description: 'Barbell lift from the floor with a conventional stance.',
      instructions:
        'Set your stance and grip, brace your torso, lift the bar close to your body and lower under control.',
    },
  },
  'sumo-deadlift': {
    uk: {
      name: 'Станова тяга сумо',
      description: 'Підйом штанги з підлоги в широкій стійці.',
      instructions:
        'Займіть широку стійку, візьміться за гриф між ногами, випряміться й плавно опустіть штангу.',
    },
    en: {
      description: 'Barbell floor lift with a wide stance.',
      instructions:
        'Take a wide stance, grip the bar between your legs, stand up and lower it steadily.',
    },
  },
  'lying-leg-curl': {
    uk: {
      name: 'Згинання ніг лежачи в тренажері',
      description: 'Згинання ніг у колінах лежачи для задньої поверхні стегон.',
      instructions:
        'Утримуйте таз на опорі, зігніть коліна, підтягуючи валик до тіла, та повільно опустіть.',
    },
    en: {
      description: 'Prone knee flexion for the hamstrings.',
      instructions: 'Keep your hips supported, curl the pad toward your body and lower it slowly.',
    },
  },
  'seated-leg-curl': {
    uk: {
      name: 'Згинання ніг сидячи в тренажері',
      description: 'Згинання ніг у колінах сидячи для задньої поверхні стегон.',
      instructions:
        'Відрегулюйте сидіння та валики, зігніть коліна проти опору й повільно поверніть.',
    },
    en: {
      description: 'Seated knee flexion for the hamstrings.',
      instructions:
        'Adjust the seat and pads, bend your knees against the resistance and return slowly.',
    },
  },
  'barbell-hip-thrust': {
    uk: {
      name: 'Сідничний міст зі штангою з опорою на лаву',
      description:
        'Розгинання в кульшових суглобах із навантаженням та опорою верхньої частини спини.',
      instructions:
        'Обіпріться верхом спини на лаву, підніміть таз до однієї лінії тулуба й стегон та опустіть.',
    },
    en: {
      description: 'Loaded hip extension with upper back supported.',
      instructions:
        'Rest your upper back on the bench, extend your hips to align the torso and thighs and lower.',
    },
  },
  'glute-bridge': {
    uk: {
      name: 'Сідничний міст лежачи',
      description: 'Розгинання в кульшових суглобах лежачи на підлозі.',
      instructions:
        'Ляжте із зігнутими колінами, відштовхніться стопами, піднімаючи таз, і повільно опустіть.',
    },
    en: {
      description: 'Hip extension performed on the floor.',
      instructions:
        'Lie with knees bent, drive through your feet to lift the hips and lower slowly.',
    },
  },
  'bulgarian-split-squat': {
    uk: {
      name: 'Болгарські спліт-присідання',
      description: 'Присідання з опорою задньої ноги на підвищення.',
      instructions:
        'Поставте задню стопу на лаву, зігніть передню ногу в коліні й кульшовому суглобі та підніміться через передню стопу.',
    },
    en: {
      description: 'Single-leg squat with the rear foot elevated.',
      instructions:
        'Place your rear foot on a bench, bend the front knee and hip, then rise through the front foot.',
    },
  },
  'walking-lunge': {
    uk: {
      name: 'Випади в русі',
      description: 'Почергові випади вперед із переміщенням.',
      instructions:
        'Зробіть крок уперед, зігніть обидва коліна в контрольованій амплітуді та перейдіть до наступного випаду.',
    },
    en: {
      description: 'Alternating forward lunges while walking.',
      instructions:
        'Step forward, bend both knees within a controlled range, then step through to the next lunge.',
    },
  },
  'standing-calf-raise': {
    uk: {
      name: 'Підйом на носки стоячи',
      description: "Підйом п'ят стоячи для литкових м'язів.",
      instructions: "Підніміть п'яти, зберігаючи рівновагу, та повільно опустіть.",
    },
    en: {
      description: 'Standing ankle plantarflexion for the calves.',
      instructions: 'Raise your heels while keeping your balance and lower them slowly.',
    },
  },
  'seated-calf-raise': {
    uk: {
      name: 'Підйом на носки сидячи',
      description: "Вправа для литкових м'язів сидячи зі зігнутими колінами.",
      instructions: "Зафіксувавши коліна під упором, підніміть п'яти й контрольовано опустіть.",
    },
    en: {
      description: 'Seated calf exercise with bent knees.',
      instructions:
        'With the knees supported under the pad, raise the heels and lower under control.',
    },
  },
  'hip-adduction-machine': {
    uk: {
      name: 'Зведення ніг у тренажері',
      description: 'Зведення стегон сидячи проти опору тренажера.',
      instructions: 'Відрегулюйте вихідну амплітуду, зведіть стегна та повільно розведіть.',
    },
    en: {
      description: 'Seated hip adduction against machine resistance.',
      instructions: 'Adjust the starting range, bring the thighs together and reopen them slowly.',
    },
  },
  'hip-abduction-machine': {
    uk: {
      name: 'Розведення ніг у тренажері',
      description: 'Розведення стегон сидячи проти опору тренажера.',
      instructions: 'Розведіть стегна проти опору в комфортній амплітуді та повільно поверніть.',
    },
    en: {
      description: 'Seated hip abduction against machine resistance.',
      instructions: 'Press the thighs outward within a comfortable range and return slowly.',
    },
  },
  plank: {
    uk: {
      name: 'Планка',
      description: 'Статична стабілізація тулуба з опорою на передпліччя.',
      instructions:
        'Обіпріться на передпліччя й носки, утримуйте тіло на одній лінії та рівно дихайте.',
    },
    en: {
      description: 'Static trunk stabilization on the forearms.',
      instructions:
        'Support yourself on forearms and toes, keep your body aligned and breathe steadily.',
    },
  },
  'side-plank': {
    uk: {
      name: 'Бічна планка',
      description: 'Статична бічна стабілізація тулуба.',
      instructions:
        'Обіпріться на одне передпліччя, підніміть таз до однієї лінії з тілом і рівно дихайте.',
    },
    en: {
      description: 'Static lateral trunk stabilization.',
      instructions:
        'Support yourself on one forearm, raise the hips into alignment and hold with steady breathing.',
    },
  },
  'cable-crunch': {
    uk: {
      name: 'Скручування на верхньому блоці',
      description: 'Згинання тулуба проти опору блока.',
      instructions:
        'Утримуйте канат біля голови, скрутіть тулуб у напрямку таза й повільно поверніться.',
    },
    en: {
      description: 'Resisted trunk flexion using a cable.',
      instructions:
        'Hold the rope near your head, curl your torso toward your pelvis and return slowly.',
    },
  },
  'hanging-knee-raise': {
    uk: {
      name: 'Підйом колін у висі',
      description: 'Підйом колін у висі зі згинанням тулуба та стегон.',
      instructions:
        'Стабільно повисніть, підніміть зігнуті коліна до тулуба та опустіть без розгойдування.',
    },
    en: {
      description: 'Hanging knee lift for trunk and hip flexion.',
      instructions: 'Hang steadily, lift bent knees toward your torso and lower without swinging.',
    },
  },
  'reverse-crunch': {
    uk: {
      name: 'Зворотні скручування',
      description: 'Вправа на підлозі зі скручуванням таза до тулуба.',
      instructions:
        'Ляжте на спину, підтягніть зігнуті коліна й плавно підкрутіть таз над підлогою, потім опустіть.',
    },
    en: {
      description: 'Floor exercise curling the pelvis toward the torso.',
      instructions:
        'Lie on your back, draw bent knees inward and gently curl the pelvis off the floor, then return.',
    },
  },
  'russian-twist': {
    uk: {
      name: 'Російські скручування',
      description: 'Контрольоване обертання тулуба сидячи.',
      instructions:
        'Сядьте із зігнутими колінами, стабілізуйте тулуб і плавно повертайтеся з боку в бік.',
    },
    en: {
      description: 'Seated controlled trunk rotation.',
      instructions:
        'Sit with knees bent, maintain a stable trunk and rotate gently from side to side.',
    },
  },
  'ab-wheel-rollout': {
    uk: {
      name: 'Викочування ролика для преса',
      description: 'Стабілізація тулуба з роликом для преса.',
      instructions:
        'Станьте на коліна, викотіть ролик уперед у контрольованій амплітуді та поверніть без прогинання спини.',
    },
    en: {
      description: 'Trunk stabilization with an exercise wheel.',
      instructions:
        'Kneel, roll the wheel forward within a controlled range and draw it back without arching your back.',
    },
  },
  'treadmill-running': {
    uk: {
      name: 'Біг на біговій доріжці',
      description: 'Безперервне кардіотренування на біговій доріжці.',
      instructions:
        'Почніть із комфортного темпу, підтримуйте рівномірні кроки та сповільніть доріжку перед сходженням.',
    },
    en: {
      description: 'Continuous cardio on a treadmill.',
      instructions:
        'Start at a manageable pace, maintain steady steps and slow the belt before stepping off.',
    },
  },
  'stationary-cycling': {
    uk: {
      name: 'Їзда на велотренажері',
      description: 'Кардіовправа на велотренажері сидячи.',
      instructions: 'Відрегулюйте сідло, плавно обертайте педалі та встановіть комфортний опір.',
    },
    en: {
      description: 'Seated cycling cardio exercise.',
      instructions: 'Adjust the saddle, pedal smoothly and set resistance to a manageable level.',
    },
  },
  'rowing-machine-cardio': {
    uk: {
      name: 'Веслування на тренажері',
      description: 'Кардіовправа, що поєднує поштовх ногами та тягу руками.',
      instructions:
        "Відштовхніться ногами, завершіть рух тягою руків'я до тулуба та плавно виконайте зворотну послідовність.",
    },
    en: {
      description: 'Cardio exercise combining leg drive and arm pull.',
      instructions:
        'Drive with your legs, finish with the handle near your torso and reverse the sequence smoothly.',
    },
  },
  'elliptical-training': {
    uk: {
      name: 'Тренування на еліптичному тренажері',
      description: 'Безперервний кардіорух на еліптичному тренажері.',
      instructions:
        'Утримуйте стопи на педалях, зберігайте рівну поставу та рухайтеся в сталому темпі.',
    },
    en: {
      description: 'Continuous elliptical cardio movement.',
      instructions:
        'Keep your feet on the pedals, maintain an upright posture and move at a steady pace.',
    },
  },
  'box-jump': {
    uk: {
      name: 'Стрибки на тумбу',
      description: 'Вибуховий стрибок на підвищення.',
      instructions:
        "Оберіть стійку тумбу відповідної висоти, застрибніть, м'яко приземліться та спустіться кроком.",
    },
    en: {
      description: 'Explosive jump onto an elevated platform.',
      instructions:
        'Choose a stable box of suitable height, jump onto it, land softly and step down.',
    },
  },
  'jump-squat': {
    uk: {
      name: 'Присідання зі стрибком',
      description: 'Вибуховий варіант присідань із вагою тіла.',
      instructions:
        "Присядьте, вистрибніть угору й м'яко приземліться перед наступним повторенням.",
    },
    en: {
      description: 'Explosive bodyweight squat variation.',
      instructions: 'Squat, jump upward and land softly before the next repetition.',
    },
  },
  burpee: {
    uk: {
      name: 'Берпі',
      description: 'Вправа для всього тіла, що поєднує присідання й перехід у планку.',
      instructions:
        'Присядьте до підлоги, відведіть ноги назад у планку, поверніться в присідання та встаньте або вистрибніть.',
    },
    en: {
      description: 'Whole-body movement combining a squat and plank transition.',
      instructions:
        'Squat to the floor, move your feet back into a plank, return to the squat and stand or jump.',
    },
  },
  'mountain-climber': {
    uk: {
      name: 'Скелелаз',
      description: 'Почергове підтягування колін у положенні планки.',
      instructions:
        'Почніть із планки на прямих руках, почергово підтягуйте коліна до грудей та утримуйте тулуб стабільним.',
    },
    en: {
      description: 'Alternating knee drives from a plank position.',
      instructions:
        'Start in a high plank, alternate bringing knees toward the chest and maintain a stable torso.',
    },
  },
  'cat-cow': {
    uk: {
      name: 'Кішка-корова',
      description: "М'яка мобілізація хребта з опорою на долоні й коліна.",
      instructions:
        "З положення на чотирьох опорах почергово округлюйте та м'яко розгинайте спину, рівно дихаючи.",
    },
    en: {
      description: 'Gentle spinal mobility on hands and knees.',
      instructions:
        'From all fours, alternate rounding and gently extending your back with steady breathing.',
    },
  },
  'bird-dog': {
    uk: {
      name: 'Птах-собака',
      description: 'Розгинання протилежних руки й ноги з положення на чотирьох опорах.',
      instructions:
        'Витягніть одну руку й протилежну ногу зі стабільним тулубом, потім змініть сторону.',
    },
    en: {
      description: 'Opposite arm and leg extension from all fours.',
      instructions:
        'Extend one arm and the opposite leg while keeping the torso steady, then switch sides.',
    },
  },
  'kneeling-hip-flexor-stretch': {
    uk: {
      name: 'Розтягування згиначів стегна на коліні',
      description: 'Мобілізація згиначів стегна в положенні на одному коліні.',
      instructions:
        'Станьте на одне коліно, плавно змістіть таз уперед з рівним тулубом і змініть сторону.',
    },
    en: {
      description: 'Hip flexor mobility in a half-kneeling position.',
      instructions:
        'Kneel on one knee, gently shift the hips forward while keeping the torso upright and switch sides.',
    },
  },
  'thoracic-rotation': {
    uk: {
      name: 'Обертання грудного відділу хребта',
      description: 'Контрольоване обертання грудного відділу для мобільності.',
      instructions:
        'Зі стабільного положення плавно поверніть верхню частину тулуба в комфортній амплітуді та поверніться.',
    },
    en: {
      description: 'Controlled upper-back rotation for mobility.',
      instructions:
        'From a stable position, gently rotate the upper torso within a comfortable range and return.',
    },
  },
};
