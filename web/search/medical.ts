/**
 * Words that belong together in medicine: one group on a line, in Arabic as students write it, in English and as an
 * abbreviation. This is material, not a rule of the search: an admin adds it with one button on "Search words", where
 * every group can then be changed or deleted. Another subject would have a list of its own.
 */
export const MEDICAL = `
القلب، heart، cardiac، CVS، cardiovascular، cardiology، جهاز الدوران، القلبية
عجز القلب، فشل القلب، قصور القلب، heart failure، CHF
احتشاء القلب، الجلطة القلبية، نوبة قلبية، heart attack، myocardial infarction، MI، ischemic heart، infarction
الذبحة الصدرية، الذبحة، angina، anginal، antianginal، ischemic heart
اضطراب النظم، عدم انتظام ضربات القلب، arrhythmia، antiarrhythmic، arrhythmias
تخطيط القلب، تخطيط، electrocardiogram، ECG، EKG
ضغط الدم، ضغط الدم المرتفع، ارتفاع الضغط، ادوية الضغط، blood pressure، hypertension، antihypertensive، BP
الاوعية الدموية، الشرايين، الشريان، الاوردة، الوريد، الدوالي، vascular، vessels، arterial، artery، venous، veins، blood supply
الدم، blood، haematology، hematology، hematopoiesis
تكوين الدم، hematopoiesis، blood formation
فقر الدم، الانيميا، نقص الحديد، anemia، anaemia، iron، hemoglobin
الهيموغلوبين، خضاب الدم، hemoglobin، haemoglobin، Hb
الحديد، iron، TIBC
فصائل الدم، فصيلة الدم، زمر الدم، blood groups، blood group، ABO، Rh
مسحة الدم، blood smear، blood smears، blood film
التخثر، تخثر الدم، الخثرة، الجلطة، جلطة، تجلط، تجلط الدم، clot، clotting، thrombosis، thrombus، DVT، antithrombotic، coagulation
مميعات الدم، مضادات التخثر، anticoagulants، antithrombotic، blood thinners، heparin، warfarin
الصمة، الانسداد، انسداد الاوعية، الانصمام، الانصمام الرئوي، embolism، embolus، PE
النزيف، النزف، bleeding، hemorrhage، haemorrhage
الوذمة، التورم، الاستسقاء، swelling، edema، oedema
الاحتقان، congestion، hyperemia
الصدمة، shock
الالتهاب، الالتهابات، inflammation، inflammatory
الالتئام، التئام الجروح، شفاء الجروح، healing، repair، wound healing
السرطان، الاورام، الورم، ورم، cancer، tumor، tumour، tumors، neoplasia، neoplasm، malignancy، oncology، anticancer، chemotherapy
موت الخلايا، اذية الخلية، cell injury، necrosis، apoptosis، نخر
الجهاز التنفسي، التنفس، الرئة، الرئتين، الرئوي، lung، lungs، pulmonary، respiratory، respiration، chest، breathing
الربو، asthma، bronchodilators، respiratory drugs
الانسداد الرئوي المزمن، مرض الرئة المزمن، الانسداد الرئوي، COPD، emphysema، bronchitis
السل، التدرن، الدرن، tuberculosis، TB، mycobacterium، mycobacteria
الدماغ، المخ، brain، cerebral، cerebrum، CNS
المخيخ، cerebellum، cerebellar
قشرة الدماغ، القشرة المخية، cerebral cortex، cortex
العقد القاعدية، basal ganglia
الحبل الشوكي، النخاع الشوكي، spinal cord، spinal
الاعصاب، العصب، الجهاز العصبي، العصبي، nerve، nerves، nervous، neurology، neuro، CNS، ANS
الاعصاب القحفية، الاعصاب الدماغية، cranial nerves، cranial nerve
الجهاز العصبي الذاتي، autonomic، sympathetic، parasympathetic، ANS
المنعكسات، ردود الفعل، رد الفعل، reflexes، reflex
الذاكرة، memory
الصرع، التشنجات، الاختلاج، epilepsy، seizures، antiepileptic، anticonvulsants
الاكتئاب، مضادات الاكتئاب، depression، antidepressants، antidepressant
الذهان، الفصام، انفصام الشخصية، psychosis، schizophrenia، antipsychotics
القلق، المهدئات، المنومات، anxiety، anxiolytic، sedative، hypnotic
الباركنسون، باركنسون، الشلل الرعاش، parkinson، parkinsonism
الكلى، الكلية، الكلوي، kidney، kidneys، renal، nephrology، nephron
وظائف الكلى، وظائف الكلية، renal function، kidney function، creatinine، urea
المدرات، مدرات البول، البول، diuretics، diuretic، urine، urinary
الجهاز البولي، البولي التناسلي، urinary، urogenital، urology
الكبد، الكبدي، liver، hepatic
وظائف الكبد، انزيمات الكبد، liver function، liver enzymes، SGPT، SGOT، ALT، AST
التهاب الكبد، فيروسات الكبد، التهاب الكبد الفيروسي، الكبد الفايروسي، hepatitis، HBV، HCV
اليرقان، الصفار، ابو صفار، jaundice، bilirubin، البيليروبين
الصفراء، املاح الصفراء، المرارة، bile، gallbladder، biliary
البنكرياس، pancreas، pancreatic
الطحال، spleen
المعدة، stomach، gastric
المريء، esophagus، oesophagus
الامعاء، الامعاء الدقيقة، الامعاء الغليظة، القولون، intestine، intestinal، bowel، colon
الجهاز الهضمي، الهضم، الهضمي، digestive، digestive system، digestion، GIT، gastrointestinal
قرحة المعدة، القرحة الهضمية، القرحة، قرحة، ulcer، peptic ulcer، PUD
سوء الامتصاص، الامتصاص، malabsorption، absorption
الاسهال، الامساك، التقيؤ، الغثيان، diarrhea، constipation، vomiting، antiemetics، antidiarrheal
الجلد، الجلدية، skin، dermatology
الحروق، حرق، burns، burn
الجروح، الجرح، wound، wounds
خياطة الجروح، الخيوط الجراحية، الخياطة، suture، sutures، suturing
الغرغرينا، الغانغرينا، الغنغرينا، gangrene
الجراحة، العمليات، الجراحي، surgery، surgical، operation
التهاب موضع الجراحة، عدوى الجروح، surgical site infection، wound infection، SSI
السوائل، الاملاح، الشوارد، fluids، fluid، electrolytes، electrolyte
العظام، العظم، الهيكل العظمي، bone، bones، skeleton، osteology، orthopedics
الغضاريف، الغضروف، cartilage
العضلات، العضلة، العضلي، muscle، muscles، muscular
الكسور، كسر، fracture، fractures
الطرف العلوي، العضو العلوي، الذراع، الساعد، اليد، الكتف، upper limb، arm، forearm، hand، shoulder
الطرف السفلي، العضو السفلي، الساق، الفخذ، القدم، الركبة، lower limb، leg، thigh، foot، knee
الراس، head
الرقبة، العنق، neck
الراس والرقبة، head and neck
الفم، oral، mouth
الانف، nasal، nose
العين، العيون، البصر، eye، eyes، orbit، orbital، vision، ophthalmology
الاذن، السمع، ear، hearing
البطن، جدار البطن، abdomen، abdominal
الصدر، القفص الصدري، thorax، chest
الحوض، pelvis، pelvic
الجهاز اللمفاوي، الغدد اللمفاوية، اللمف، lymphatic، lymph، lymphedema
الجهاز التناسلي، التناسلي، reproductive، genital
الجهاز التناسلي الذكري، الخصية، male reproductive، testis
الجهاز التناسلي الانثوي، التكاثر الانثوي، المبيض، الرحم، female reproductive، ovary، uterus
النسائية، النسائية والتوليد، التوليد، gynecology، obstetrics، gyn، obs، gynaecology
الحمل، الحامل، pregnancy، pregnant، antenatal
الولادة، المخاض، الطلق، labour، labor، delivery، birth
رعاية الحامل، ما قبل الولادة، متابعة الحمل، antenatal care، prenatal
الاباضة، الاخصاب، التخصيب، الانغراس، التبويض، ovulation، fertilization، implantation
المشيمة، placenta، fetal membranes
الجنين، الاجنة، علم الاجنة، التكوين الجنيني، embryology، embryo، fetus، fetal، embryonic
تكوين الامشاج، الامشاج، النطف، gametogenesis، spermatogenesis، oogenesis
الهرمونات، الهرمون، hormones، hormone
الغدد الصماء، الغدد، الصماء، endocrine، endocrinology، glands
الغدة الدرقية، الدرقية، thyroid
الغدة الكظرية، الكظرية، الكورتيزون، adrenal، cortisone، corticosteroids
السكري، السكر، داء السكري، ادوية السكري، الانسولين، diabetes، diabetic، insulin، DM
فحص السكر، سكر الدم، الكلوكوز، الجلوكوز، glucose، blood glucose، sugar
السكر التراكمي، التراكمي، HbA1c
تحمل الكلوكوز، glucose tolerance، GTT، OGTT
الكاربوهيدرات، الكربوهيدرات، carbohydrates، carbohydrate، CHO، sugars
تحلل السكر، التحلل السكري، glycolysis
دورة كريبس، حلقة كريبس، krebs cycle، krebs، citric acid cycle، TCA
الدهون، الشحوم، الاحماض الدهنية، fatty acids، fatty acid، lipid، lipids، fat، fats، fatty، triglycerides، antihyperlipidemic
الكولسترول، الكوليسترول، الكوليستيرول، كولسترول، cholesterol، HDL، LDL
البروتينات، البروتين، protein، proteins
الاحماض الامينية، amino acids، amino acid
الاحماض النووية، احماض نووية، المادة الوراثية، nucleic acids، DNA، RNA
الانزيمات، انزيم، enzymes، enzyme، enzymology
الفيتامينات، فيتامين، vitamin، vitamins
المعادن، minerals، mineral
الكالسيوم، calcium
البوتاسيوم، potassium
الصوديوم، sodium
التوازن الحامضي القاعدي، الحامض والقاعدة، الحمض والقاعدة، الحوامض والقواعد، acid base، acid-base balance، acidosis، alkalosis
حامض اليوريك، حمض اليوريك، حمض البول، النقرس، داء الملوك، gout، uric acid
الكيمياء الحياتية، الكيمياء، biochemistry، chemistry
الاحياء المجهرية، المايكرو، مايكروبيولوجي، microbiology، micro
البكتيريا، بكتريا، الجراثيم، bacteria، bacterial، bacteriology، microbiology
المكورات العنقودية، المكورات، العنقوديات، staphylococci، staphylococcus، staph
المكورات السبحية، المسبحيات، streptococci، streptococcus، strep
الكزاز، التيتانوس، tetanus، tetani، clostridium
الخناق، الدفتيريا، diphtheria
السعال الديكي، pertussis، whooping cough
الكوليرا، فيبريو، cholera، vibrio
التيفوئيد، التايفوئيد، typhoid، salmonella، salmonellae
الحمى المالطية، حمى مالطا، البروسيلا، brucella، brucellosis، malta fever
جرثومة المعدة، بكتيريا المعدة، H pylori، helicobacter، helicobacter pylori
عدوى المستشفيات، nosocomial، hospital infection
التعقيم، sterilization، sterilisation، disinfection
الاوساط الزرعية، الزرع، culture media، culture
صبغة كرام، الصبغات، صبغ البكتيريا، staining، gram stain، stain
الفيروسات، الفايروسات، فيروس، فايروس، virus، viruses، viral، virology
الايدز، نقص المناعة، نقص المناعة المكتسب، HIV، AIDS، human immunodeficiency
الانفلونزا، influenza، flu، orthomyxoviruses
كورونا، كوفيد، covid، covid-19، coronavirus، corona
المناعة، الجهاز المناعي، immunity، immune، immunology
الاجسام المضادة، الاجسام المناعية، antibodies، antibody، immunoglobulins، immunoglobulin
امراض المناعة الذاتية، المناعة الذاتية، autoimmune
الحساسية، فرط الحساسية، allergy، hypersensitivity
اللقاحات، اللقاح، التطعيم، vaccine، vaccines، vaccination
زراعة الاعضاء، رفض العضو، transplantation، transplant
الطفيليات، طفيلي، parasites، parasite، parasitology
الملاريا، المتصورة، malaria، plasmodium
اللشمانيا، الليشمانيا، حبة بغداد، leishmania، leishmaniasis، kala azar
داء المقوسات، داء القطط، toxoplasma، toxoplasmosis
الاميبا، amoeba، ameba، histolytica، E.histolytica
الجيارديا، giardia
الديدان، ديدان، worms، worm، helminths، nematodes، cestodes، flukes
الديدان الشريطية، الشريطيات، tapeworm، tapeworms، cestodes، taenia
الديدان الكبدية، liver flukes، fasciola
الاكياس المائية، الكيس المائي، hydatid، hydatid cyst، echinococcus
البلهارزيا، schistosoma، bilharzia، blood flukes
الادوية، الدواء، ادوية، علم الادوية، الفارما، drugs، drug، medicines، pharmacology، pharma
طرق اعطاء الدواء، routes of administration
الوصفة الطبية، كتابة الوصفة، prescription، medical prescription، Rx
المضادات الحيوية، المضاد الحيوي، المضادات، antibiotics، antibiotic، antimicrobials، antimicrobial، antibacterial
مضادات الفيروسات، antivirals، antiviral
حاصرات بيتا، beta blockers، beta blocker، propranolol
المسكنات، مسكنات الالم، مسكن، الالم، painkillers، painkiller، analgesics، analgesic، NSAIDs، NSAID، pain، opioids، narcotic
التخدير، البنج، المخدر، anesthesia، anaesthesia، anesthetics
علم الامراض، الامراض، diseases، disease، الباثولوجي، باثولوجي، pathology، patho
التشريح، اناتومي، anatomy، anatomical
الفسلجة، فسلجة، الفسيولوجي، علم وظائف الاعضاء، physiology، physio
الانسجة، النسيج، هستولوجي، علم الانسجة، histology، histo، tissue
النسيج الظهاري، الطلائي، epithelial، epithelium، epithelia
النسيج الضام، connective tissue
الخلية، الخلايا، cell، cells، cellular
غشاء الخلية، الغشاء الخلوي، cell membrane
الوراثة، الجينات، الامراض الوراثية، genetics، genetic، genes
السمعيات، الصوت، الاصوات، sound
الضوء، light
التسحيح، المعايرة، titration
الكحول، الكحولات، alcohol، alcohols
تضاعف الدنا، تضاعف الحامض النووي، الدنا، DNA، DNA replication
الجهاز الحوفي، النظام الحوفي، limbic
الجهاز الحسي، الحس، الاحساس، الحسي، sensory، sensation
الفلورا الطبيعية، الفلورا، الفلورا الجرثومية، normal flora، flora
الضغط، pressure، hypertension، blood pressure
اللولبيات، لولبية، spirochetes، syphilis، السفلس
السيدوموناس، سيودوموناس، pseudomonas، الزائفة
المتممة، نظام المتممة، المكمل، complement، complement system
المثقبيات، المثقبة، مرض النوم، trypanosoma، trypanosomiasis
حاصرات المسكارين، muscarinic blockers، muscarinic، anticholinergic
مضادات الالتهاب، مضاد للالتهاب، مضادة للالتهاب، NSAIDs، NSAID، anti-inflammatory
طرق الاعطاء، routes of administration
الاشكال الدوائية، اشكال الجرعات، الجرعة، dosage forms، dosage
اخذ العينات، sampling
امواج الدماغ، امواج المخ، تخطيط الدماغ، brain waves، EEG
مسحات الدم، مسحة دم، blood smears، blood smear
الفحص البدني، الفحص الجسدي، physical examination
دورة الحمض الستاري، دورة حامض الستريك، citric acid cycle
اكسدة بيتا، beta oxidation
الاجسام الكيتونية، اجسام الكيتون، ketone bodies، ketonebodies، ketone
الجذور الحرة، جذور حرة، free radicals، مضادات الاكسدة، antioxidants
الدهون الثلاثية، ثلاثي الغليسيريد، الشحوم الثلاثية، triglycerides، triacylglycerols
اصابات الاعصاب، اصابات عصبية، nerve injuries
الجزيئات الحيوية، المركبات الحيوية، biomolecules
الالدهيدات، الكيتونات، aldehydes، ketones
المحاليل، محلول، solutions، solution
السلامة الكيميائية، السلامة، chemical safety، safety
الحشرات، الحشرات الطبية، entomology، medical entomology
المفازات، المفجرات الجراحية، المصارف الجراحية، drains، surgical drains
التهاب الشغاف، الشغاف، endocarditis
نقص التروية، الاحتشاء، ischemia، ischemic، infarction
الفيزياء الطبية، الفيزياء، medical physics، physics
المجهر، microscope
الاشعاع، النووية، radiation، nuclear، radiology
العلامات الحيوية، vital signs
فحص المريض، الفحص السريري، physical examination، examination، clinical examination
طب المجتمع، community medicine، community
الاحصاء، احصاء، statistics، sampling، sample، chi-squared
التغذية، الغذاء، nutrition، diet
التسمم الغذائي، تسمم الطعام، food poisoning
الباطنية، الطب الباطني، internal medicine، medicine
الاسئلة، اسئلة، questions، MCQ، MCQs
المختبر، مختبر، العملي، عملي، lab، practical، laboratory
`;
/** One group on a line, its words separated by commas. */
export const groupsOf = (list: string): string[][] => list.split("\n").filter((line) => line.trim()).map((line) => line.split(/[,،;؛]/).map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean));
