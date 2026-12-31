// syllabus-data.js - BCS preliminary topics.
// Topic headings follow the PSC preliminary syllabus. Marks are the 50th BCS split (200).
// To change a topic, edit its text. Never change or reuse an id (your ticks are saved by id).
// Bangla and English carry star priority counted from 12 past BCS preliminaries (35th-50th):
//   s = stars (9, 7, 5, 3, 1, 0), m = expected marks in one paper, mixed = too scattered to star.
//   [id, name, { old, items }] is a chapter folder; old is the broad heading it replaced.
export const SUBJECTS = [
  { id: "ban", name: "বাংলা ভাষা ও সাহিত্য", marks: 30, topics: [
    ["ban_1", "প্রয়োগ-অপপ্রয়োগ, বানান ও বাক্যশুদ্ধি", { s: 7, m: 2.5 }],
    ["ban_c2", "পরিভাষা, সমার্থক ও বিপরীতার্থক শব্দ", { old: "ban_2", items: [
      ["ban_syn", "সমার্থক, বিপরীত শব্দ ও শব্দার্থ", { s: 7, m: 2.1 }],
      ["ban_par", "পরিভাষা", { s: 3, m: 0.7 }]
    ] }],
    ["ban_c3", "ধ্বনি, বর্ণ, শব্দ, পদ ও বাক্য", { old: "ban_3", items: [
      ["ban_dho", "ধ্বনি ও বর্ণ", { s: 7, m: 2.0 }],
      ["ban_shb", "শব্দের উৎস ও গঠন", { s: 5, m: 1.4 }],
      ["ban_vya", "ভাষা, ব্যাকরণ ও অভিধানের ইতিহাস", { s: 5, m: 1.1 }],
      ["ban_bag", "বাগধারা ও এক কথায় প্রকাশ", { s: 5, m: 1.1 }],
      ["ban_bak", "বাক্য", { s: 3, m: 0.7 }],
      ["ban_pad", "পদ", { s: 3, m: 0.5 }],
      ["ban_kar", "কারক ও বিভক্তি", { s: 1, m: 0.4 }],
      ["ban_chh", "ছন্দ ও অলংকার", { s: 1, m: 0.3 }]
    ] }],
    ["ban_c4", "প্রত্যয়, সন্ধি ও সমাস", { old: "ban_4", items: [
      ["ban_sam", "সমাস", { s: 5, m: 1.0 }],
      ["ban_pro", "প্রত্যয় ও উপসর্গ", { s: 3, m: 0.6 }],
      ["ban_son", "সন্ধি", { s: 3, m: 0.5 }]
    ] }],
    ["ban_c5", "প্রাচীন ও মধ্যযুগের সাহিত্য", { old: "ban_5", items: [
      ["ban_med", "মধ্যযুগের সাহিত্য", { s: 9, m: 3.4 }],
      ["ban_cha", "চর্যাপদ", { s: 5, m: 1.0 }],
      ["ban_fol", "লোকসাহিত্য ও বাউল", { s: 3, m: 0.6 }]
    ] }],
    ["ban_c6", "আধুনিক যুগের সাহিত্য (১৮০০–বর্তমান)", { old: "ban_6", items: [
      ["ban_bdm", "বাংলাদেশ পর্বের সাহিত্য", { s: 5, m: 1.9 }],
      ["ban_rab", "রবীন্দ্রনাথ ঠাকুর", { s: 5, m: 1.1 }],
      ["ban_muk", "মুক্তিযুদ্ধ ও ভাষা আন্দোলনের সাহিত্য", { s: 3, m: 0.7 }],
      ["ban_naz", "কাজী নজরুল ইসলাম", { s: 3, m: 0.7 }],
      ["ban_pat", "পত্রিকা ও সাময়িকী", { s: 3, m: 0.6 }],
      ["ban_bnk", "বঙ্কিমচন্দ্র চট্টোপাধ্যায়", { s: 3, m: 0.5 }],
      ["ban_vid", "ঈশ্বরচন্দ্র বিদ্যাসাগর", { s: 1, m: 0.4 }],
      ["ban_mmh", "মীর মশাররফ হোসেন", { s: 1, m: 0.4 }],
      ["ban_jas", "জসীমউদ্‌দীন", { s: 1, m: 0.3 }],
      ["ban_fwc", "ফোর্ট উইলিয়াম কলেজ", { s: 1, m: 0.3 }],
      ["ban_din", "দীনবন্ধু মিত্র", { s: 1, m: 0.2 }],
      ["ban_jib", "জীবনানন্দ দাশ", { s: 1, m: 0.2 }],
      ["ban_mmd", "মাইকেল মধুসূদন দত্ত", { s: 1, m: 0.1 }],
      ["ban_prc", "প্রমথ চৌধুরী", { s: 1, m: 0.1 }],
      ["ban_rok", "বেগম রোকেয়া", { s: 0, m: 0.0 }],
      ["ban_oth", "অন্যান্য আধুনিক লেখক ও রচনা", { m: 2.6, mixed: true }]
    ] }]
  ] },
  { id: "eng", name: "English Language and Literature", marks: 30, topics: [
    ["eng_c1", "Parts of speech", { old: "eng_1", items: [
      ["eng_vrb", "Verbs and non-finites", { s: 5, m: 1.8 }],
      ["eng_prep", "Preposition", { s: 5, m: 1.7 }],
      ["eng_nou", "Noun, pronoun, determiner, gender, number", { s: 5, m: 1.2 }],
      ["eng_pos", "Identify the part of speech", { s: 3, m: 0.8 }],
      ["eng_conj", "Conjunction", { s: 1, m: 0.2 }]
    ] }],
    ["eng_c2", "Idioms, phrases and clauses", { old: "eng_2", items: [
      ["eng_idm", "Idioms and phrasal verbs", { s: 5, m: 1.6 }],
      ["eng_cls", "Clauses and phrases", { s: 3, m: 0.7 }]
    ] }],
    ["eng_c3", "Corrections and transformations", { old: "eng_3", items: [
      ["eng_trn", "Voice, narration, degree and transformation", { s: 5, m: 1.8 }],
      ["eng_cor", "Correction", { s: 3, m: 0.9 }]
    ] }],
    ["eng_c4", "Words: meanings, synonyms, antonyms, spellings, usage", { old: "eng_4", items: [
      ["eng_mng", "Word meaning, synonym and antonym", { s: 9, m: 3.0 }],
      ["eng_spl", "Spelling", { s: 3, m: 0.7 }],
      ["eng_usg", "Word use and formation", { s: 1, m: 0.4 }],
      ["eng_anl", "Analogy and grammar terms", { s: 1, m: 0.1 }]
    ] }],
    ["eng_5", "Composition: parts of paragraphs, letters, applications", { s: 1, m: 0.2 }],
    ["eng_c6", "Literature: writers and works (Elizabethan to 21st century)", { old: "eng_6", items: [
      ["eng_mod", "Modern (20th century) literature", { s: 9, m: 3.0 }],
      ["eng_rom", "Romantic period", { s: 7, m: 2.5 }],
      ["eng_shk", "Shakespeare", { s: 7, m: 2.4 }],
      ["eng_vic", "Victorian period", { s: 7, m: 2.1 }],
      ["eng_neo", "Restoration and 18th century", { s: 5, m: 1.2 }],
      ["eng_mil", "17th century", { s: 5, m: 1.0 }],
      ["eng_aml", "American literature", { s: 3, m: 0.7 }],
      ["eng_ltm", "Literary terms", { s: 3, m: 0.5 }],
      ["eng_per", "Literary periods and ages", { s: 1, m: 0.4 }],
      ["eng_elz", "Other Elizabethan writers", { s: 1, m: 0.4 }],
      ["eng_oth", "Other literature", { m: 0.6, mixed: true }]
    ] }],
    ["eng_7", "Literature: quotations from drama and poetry", { s: 9, m: 3.7 }]
  ] },
  { id: "bd", name: "বাংলাদেশ বিষয়াবলি", marks: 25, topics: [
    ["bd_1", "ইতিহাস, সংস্কৃতি ও মুক্তিযুদ্ধ"],
    ["bd_2", "কৃষিজ সম্পদ"],
    ["bd_3", "জনসংখ্যা, আদমশুমারি ও নৃগোষ্ঠী"],
    ["bd_4", "অর্থনীতি"],
    ["bd_5", "শিল্প ও বাণিজ্য"],
    ["bd_6", "সংবিধান"],
    ["bd_7", "রাজনৈতিক ব্যবস্থা"],
    ["bd_8", "সরকার ব্যবস্থা"],
    ["bd_9", "জাতীয় অর্জন, ব্যক্তিত্ব, প্রতিষ্ঠান ও সাম্প্রতিক ঘটনা"]
  ] },
  { id: "int", name: "আন্তর্জাতিক বিষয়াবলি", marks: 25, topics: [
    ["int_1", "বৈশ্বিক ইতিহাস, আন্তর্জাতিক ব্যবস্থা ও ভূ-রাজনীতি"],
    ["int_2", "আন্তর্জাতিক নিরাপত্তা ও ক্ষমতা সম্পর্ক"],
    ["int_3", "সাম্প্রতিক ও চলমান ঘটনাপ্রবাহ"],
    ["int_4", "আন্তর্জাতিক পরিবেশগত ইস্যু ও কূটনীতি"],
    ["int_5", "আন্তর্জাতিক সংগঠন ও অর্থনৈতিক প্রতিষ্ঠান"]
  ] },
  { id: "geo", name: "ভূগোল, পরিবেশ ও দুর্যোগ ব্যবস্থাপনা", marks: 10, topics: [
    ["geo_1", "অবস্থান, সীমানা ও ভূ-রাজনৈতিক গুরুত্ব"],
    ["geo_2", "ভৌত পরিবেশ ও সম্পদ"],
    ["geo_3", "বাংলাদেশের পরিবেশ ও প্রধান চ্যালেঞ্জ"],
    ["geo_4", "আবহাওয়া ও জলবায়ু পরিবর্তনের প্রভাব"],
    ["geo_5", "প্রাকৃতিক দুর্যোগ ও ব্যবস্থাপনা"]
  ] },
  { id: "sci", name: "সাধারণ বিজ্ঞান", marks: 15, topics: [
    ["sci_1", "ভৌত বিজ্ঞান: পদার্থ ও রসায়ন"],
    ["sci_2", "ভৌত বিজ্ঞান: শক্তি, তড়িৎ, আলো ও শব্দ"],
    ["sci_3", "জীববিজ্ঞান: কোষ, মানবদেহ ও পুষ্টি"],
    ["sci_4", "জীববিজ্ঞান: বংশগতি, জীববৈচিত্র্য ও রোগ"],
    ["sci_5", "আধুনিক বিজ্ঞান: পৃথিবী, মহাবিশ্ব ও বায়ুমণ্ডল"]
  ] },
  { id: "ict", name: "কম্পিউটার ও তথ্যপ্রযুক্তি", marks: 15, topics: [
    ["ict_1", "কম্পিউটারের ইতিহাস, প্রকারভেদ ও অঙ্গসংগঠন"],
    ["ict_2", "সংখ্যা পদ্ধতি ও অপারেটিং সিস্টেম"],
    ["ict_3", "প্রোগ্রাম, ডাটাবেস, ভাইরাস ও ফায়ারওয়াল"],
    ["ict_4", "নেটওয়ার্ক, ইন্টারনেট ও মোবাইল প্রযুক্তি"],
    ["ict_5", "ই-কমার্স, ক্লাউড, সামাজিক যোগাযোগ ও সাইবার অপরাধ"]
  ] },
  { id: "math", name: "গাণিতিক যুক্তি", marks: 20, topics: [
    ["math_1", "বাস্তব সংখ্যা, ল.সা.গু-গ.সা.গু, শতকরা, সুদ, অনুপাত, লাভ-ক্ষতি"],
    ["math_2", "বীজগাণিতিক সূত্র, উৎপাদক, সমীকরণ ও অসমতা"],
    ["math_3", "সূচক, লগারিদম, সমান্তর ও গুণোত্তর ধারা"],
    ["math_4", "জ্যামিতি ও পরিমিতি"],
    ["math_5", "সেট, বিন্যাস-সমাবেশ, পরিসংখ্যান ও সম্ভাব্যতা"]
  ] },
  { id: "men", name: "মানসিক দক্ষতা", marks: 15, topics: [
    ["men_1", "ভাষাগত যৌক্তিক বিচার"],
    ["men_2", "সমস্যা সমাধান"],
    ["men_3", "বানান ও ভাষা"],
    ["men_4", "যান্ত্রিক দক্ষতা"],
    ["men_5", "স্থানাঙ্ক সম্পর্ক"],
    ["men_6", "সংখ্যাগত ক্ষমতা"]
  ] },
  { id: "eth", name: "নৈতিকতা, মূল্যবোধ ও সুশাসন", marks: 15, topics: [
    ["eth_1", "সংজ্ঞা এবং মূল্যবোধ ও সুশাসনের সম্পর্ক"],
    ["eth_2", "ব্যক্তি, সমাজ ও জাতীয় জীবনে গুরুত্ব"],
    ["eth_3", "জাতীয় উন্নয়নে প্রভাব"],
    ["eth_4", "সুশাসন প্রতিষ্ঠার উপায়, সুফল ও অভাবের ক্ষতি"]
  ] }
];
// END OF FILE: syllabus-data.js
