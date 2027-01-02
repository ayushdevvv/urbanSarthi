"""How the citizen assistant reads Hindi, times and health questions, and what it says in each language.

A Hindi question is first turned into the plain English the rest of the assistant understands
("लखनऊ की हवा कैसी है?" -> "air in lucknow"), then the answer is written in Hindi.
"""
from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timedelta

# --- Hindi and Hinglish questions ---------------------------------------------------------------

PLACES = {
    "लखनऊ": "lucknow", "लखनउ": "lucknow", "दिल्ली": "delhi", "नई दिल्ली": "new delhi", "कानपुर": "kanpur", "गोवा": "goa", "मुंबई": "mumbai", "मुम्बई": "mumbai", "बेंगलुरु": "bengaluru", "जयपुर": "jaipur",
    "चारबाग": "charbagh", "चारबाग रेलवे स्टेशन": "charbagh", "चारबाग स्टेशन": "charbagh", "हजरतगंज": "hazratganj", "गोमती नगर": "gomti nagar", "गोमतीनगर": "gomti nagar", "आलमबाग": "alambagh", "अमीनाबाद": "aminabad", "मुंशी पुलिया": "munshi pulia",
    "इंदिरा नगर": "indira nagar lucknow", "इंदिरानगर": "indira nagar lucknow", "बडा इमामबाडा": "bara imambara", "लखनऊ एयरपोर्ट": "lucknow airport", "लखनऊ हवाई अड्डा": "lucknow airport",
    "इंडिया गेट": "india gate", "कनॉट प्लेस": "connaught place", "आनंद विहार": "anand vihar", "कश्मीरी गेट": "kashmere gate", "अक्षरधाम": "akshardham", "हौज खास": "hauz khas", "एम्स": "aiims",
    "नई दिल्ली रेलवे स्टेशन": "new delhi railway station", "पणजी": "panaji", "मडगांव": "margao", "कलंगुट": "calangute",
}
CITY_HINDI = {"Lucknow": "लखनऊ", "Delhi": "दिल्ली", "New Delhi": "नई दिल्ली", "Delhi NCR": "दिल्ली एनसीआर", "Kanpur": "कानपुर", "Goa": "गोवा", "Mumbai": "मुंबई", "Bengaluru": "बेंगलुरु", "Jaipur": "जयपुर", "your area": "आपके इलाक़े"}

_MEANINGS = (      # (what the person may write, what it means here)
    ("air", r"हवा|वायु|प्रदूषण|एक्यूआई|धुआं|धुंध|मास्क|\bhawa\b|\bpradu?o?o?shan\b"),
    ("traffic", r"ट्रैफिक|ट्रेफिक|यातायात|जाम\b|भीड|\bjam\b"), ("rain weather", r"बारिश|मौसम|कोहरा|\bbaa?rish\b|\bmausam\b"), ("nearest hospital", r"अस्पताल|\baspatal\b|\bhospital\b"), ("nearest petrol pump", r"पेट्रोल पंप|\bpetrol\b"), ("nearest pharmacy", r"दवा की दुकान|मेडिकल स्टोर|\b(medical store|chemist|pharmacy|dawa)\b"),
    ("hurt", r"घायल|चोट|बेहोश|खून"), ("on fire", r"आग लग|\baag lag"), ("ambulance number", r"ए[मं]्?बुलेंस|पुलिस (का )?नंबर"), ("fare", r"किराया|किराए"), ("parking", r"पार्किंग"), ("last metro time", r"मेट्रो.*(कब|समय|आखिरी|पहली)|(आखिरी|पहली).*मेट्रो"), ("best time", r"सबसे (अच्छा|साफ) समय|किस समय|कब (जाना|निकल|टहल)"),
    ("asthma", r"अस्थमा|दमा\b|\bdama\b"), ("breathing", r"सांस|साँस|फेफड|\bsaans\b"), ("heart", r"दिल की|दिल के मरीज|हृदय"), ("elderly", r"बुजुर्ग|बूढ|दादा|दादी|नाना|नानी|\b(bu[zj]urg|dadi|dada|nani|nana)\b"), ("children", r"बच्च|शिशु|\bbac?h?c?h+[aeo]n?\b"), ("pregnant", r"गर्भवती"),
    ("go out", r"बाहर|टहल|सैर|दौडने|व्यायाम|कसरत|खेल|\b(bahar|walk|ghoo?m\w*|tahal\w*|khel\w*)\b"), ("safe", r"सुरक्षित|ठीक (रहेगा|है|होगा)|\b(safe|thee?k|thik|surakshit)\b"),
    ("bike", r"बाइक|मोटरसाइकिल|स्कूटर|स्कूटी"), ("auto", r"ऑटो|रिक्शा"), ("car", r"\bकार\b|टैक्सी"), ("metro", r"मेट्रो"), ("bus", r"\bबस\b(?! से)"), ("report", r"शिकायत|रिपोर्ट"),
    ("pothole", r"गड्ढ|टूटी सडक|खराब सडक"), ("waterlogging", r"जलभराव|पानी भर"), ("accident", r"दुर्घटना|एक्सीडेंट|हादसा"), ("broken signal", r"(सिग्नल|लाइट).*(खराब|बंद|टूट)"),
    ("on foot", r"पैदल"), ("cycle", r"साइकिल|साईकिल"),
)
_TIMES = (
    ("day after tomorrow", r"परसों|\bparso+n?\b"), ("tomorrow", r"\bकल\b|\bkal\b"), ("today", r"\bआज\b|\baaj\b"),
    ("morning", r"सुबह|सवेरे|\bsubah\b"), ("afternoon", r"दोपहर|\bdopahar\b"), ("evening", r"शाम|\bshaam\b|\bsham\b"), ("night", r"\bरात\b|\braat\b"),
)
_JOIN = {"की", "का", "के", "में", "मे", "पर", "ki", "ka", "ke", "mein", "me"}
_NOT_A_PLACE = set("""क्या है हैं हो कैसी कैसा कैसे कितनी कितना कहां अभी आज कल परसों सुबह शाम दोपहर रात मुझे मैं हम मेरे मेरी मेरा हमारे हमारी अपने पिता पापा माता मम्मी मां दादा दादी बेटे बेटी बच्चों बच्चे भाई बहन दोस्त लिए को से तक और या इस उस
 हवा वायु प्रदूषण ट्रैफिक यातायात जाम मौसम सडक घर शहर इलाके बाहर जाना बताओ बताइए बताएं बारे समय ठीक सुरक्षित अस्थमा दमा सांस मेट्रो बस पास एक्यूआई गड्ढा गड्ढे शिकायत
 kya hai hain ho kaisi kaisa kaise abhi aaj kal subah shaam raat mujhe mere meri papa mummy bahar hawa traffic aqi pradushan batao jana paas ghar air kaun kahan kahaan kitna kitni aas nazdeek najdik hospital bataiye theek thik dadi dada nana nani baccha bacche bachche""".split())
_HINGLISH = re.compile(r"\b(hai|hain|kya|kaisi|kaise|kaisa|kaun|kahan|kahaan|kitna|kitni|hawa|pradushan|rasta|raasta|jana|jaana|jaun|jaaye|jaye|batao|bataiye|mujhe|nahi|nahin|aaj|subah|shaam|bahar|theek|thik|chahiye|sakt[aei]|paas)\b", re.IGNORECASE)


def is_hinglish(text: str) -> bool:
    """Hindi typed in English letters. It is answered in Hindi."""
    return not is_devanagari(text) and bool(_HINGLISH.search(text))


# Python's \b does not know Hindi vowel signs, so "दमा" would never end and "निकल" would contain "कल".
_LETTER = r"[\w\u0900-\u0963]"
_EDGE = rf"(?:(?<!{_LETTER})(?={_LETTER})|(?<={_LETTER})(?!{_LETTER}))"


def _search(pattern: str, text: str):
    return re.search(pattern.replace(r"\b", _EDGE), text)


def fold(text: str) -> str:
    """Lower case, without the dot that people often leave out (ज़/ज, ड़/ड)."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFD", text).replace("\u093c", "")).lower()


def is_devanagari(text: str) -> bool:
    return bool(re.search(r"[\u0900-\u097f]", text))


def _place_name(words: list[str]) -> str:
    name = " ".join(words)
    return PLACES.get(name, name)


def _place_before_joiner(text: str) -> str | None:
    """"लखनऊ की हवा", "क्या गोमती नगर में जाम है", "hawa kaisi hai lucknow mein" -> the place."""
    words = re.sub(r"[?।.!,]", " ", text).split()
    for index, word in enumerate(words):
        if word not in _JOIN:
            continue
        found: list[str] = []
        for previous in reversed(words[:index]):
            if previous in _NOT_A_PLACE or previous in _JOIN or len(found) == 4:
                break
            found.insert(0, previous)
        if found:
            return _place_name(found)
    return next((english for hindi, english in sorted(PLACES.items(), key=lambda item: -len(item[0])) if re.search(rf"(?<!\S){hindi}(?!\S)", " ".join(words))), None)


def plain_english(question: str) -> str:
    """The same question in the simple English the assistant reads. English questions come back unchanged."""
    if not is_devanagari(question) and not _HINGLISH.search(question):
        return question
    text = re.sub(r"\s+", " ", fold(question)).strip()
    meanings = [english for english, pattern in _MEANINGS if _search(pattern, text)]
    if not is_devanagari(question):
        meanings += [word for word in ("air", "aqi", "traffic", "asthma", "metro", "safe") if re.search(rf"\b{word}\b", text) and word not in meanings]
    if {"asthma", "breathing", "heart", "elderly", "children", "pregnant"} & set(meanings) and _search(r"सकत|\bsakt", text):
        meanings.append("can")      # "can she go to the park?"
    if "go out" in meanings and "safe" not in meanings:
        meanings.append("safe")
    when = " ".join(english for english, pattern in _TIMES if _search(pattern, text))
    when = when.replace("day after tomorrow tomorrow", "day after tomorrow")
    wanted = re.sub(r"(मेट्रो|बस|कार|बाइक|ट्रेन|साइकिल|metro|bus|car|bike) (से|se)\b", " ", text)
    trip = re.search(r"(?:^|[\s,])((?:[^\s,?।]+ ){0,4}?[^\s,?।]+) (?:से|se) ((?:[^\s,?।]+ ?){1,5})", wanted)
    if trip and not {"report", "asthma", "safe"} & set(meanings):
        end = []
        for word in trip.group(2).split():
            if word in _JOIN or word in _NOT_A_PLACE or re.match(r"(जा|पहुंच|पहुँच|रास्त|मार्ग|दूर|कितन|जल्दी|बाइक|मेट्रो|ऑटो|कार$|टैक्सी|ja|pahu|ras|raas|kitn|metro$|bike$|auto$)", word):
                break
            end.append(word)
        start = trip.group(1).split()
        while start and start[0] in _NOT_A_PLACE:
            start.pop(0)
        if start and end:
            ways = [way for way in ("metro", "bike", "auto", "car", "bus") if way in meanings]
            if len(ways) > 1:
                return f"{' or '.join(ways)} from {_place_name(start)} to {_place_name(end)}"
            how = " on foot" if "on foot" in meanings else " cycle" if "cycle" in meanings else ""
            return f"{'metro ' if 'metro' in meanings else ''}from {_place_name(start)} to {_place_name(end)}{how}"
    place = _place_before_joiner(text)
    going = re.search(r"(कैसे (जा|पहुं|पहुँ)|जाना है|रास्ता|kaise ja|jana hai|rasta)", text)
    if going and not meanings:
        words = [w for w in re.sub(r"[?।.!,]", " ", text).split() if w not in _NOT_A_PLACE and w not in _JOIN and not re.match(r"(जा|पहुं|पहुँ|रास्त|कैसे|ja|pahu|ras|raas)", w)]
        if words:
            return f"route to {_place_name(words[:4])}"
    if not meanings and not place:
        return question
    if place and place in meanings:
        place = None
    return " ".join([*meanings, when, f"near {place}" if place else ""]).strip()


# --- Trips and follow-up questions said in other ways -------------------------------------------------

def read_trip(text: str) -> str:
    """"I'm at Alambagh, how do I get to Gomti Nagar?" and "the way to Alambagh from Gomti Nagar" -> "from … to …"."""
    if re.search(r"\bfrom\s+\S.*\bto\s+\S", text, re.IGNORECASE):
        return text
    place = r"([A-Za-z][\w .'-]{2,40}?)"
    turned = re.search(rf"\b(?:reach|visit|(?:get|go|going|route|way|directions?|travel)\s+to|how far is)\s+(?:(?:reach|get to|go to)\s+)?(?:the\s+)?{place}\s+from\s+(?!here\b|my location\b){place}[?.!]*$", text, re.IGNORECASE)
    if turned:
        return f"from {turned.group(2)} to {turned.group(1)}"
    at = re.search(rf"\b(?:i.?m|i am|we.?re|we are)\s+(?:now |currently )?(?:at|in|near)\s+(?:the )?{place}(?=\s*[,.?!]|\s+(?:and|how|i|we|now|right)\b|$)", text, re.IGNORECASE)
    if not at or not re.search(r"\bhow\b.*\b(get|reach|go|travel)\b|\b(route|way|directions?)\b|\b(need|want|have) to (go|get|reach|be)\b", text, re.IGNORECASE):
        return text
    rest = text[:at.start()] + " | " + text[at.end():]
    there = re.search(rf"\b(?:reach|(?:get|go|going|route|way|directions?|travel|be) (?:to|at|in))\s+(?!there\b)(?:the )?{place}\s*(?:[,.?!|]|$)", rest, re.IGNORECASE) or re.search(r"\b(?:in|at|to)\s+(?:the )?((?:[A-Z][\w'-]*\s?){1,4})", rest)
    return f"from {at.group(1).strip()} to {there.group(1).strip()}" if there else text


def same_as_before(text: str, recent: list[str] | None) -> str | None:
    """"And what about tomorrow morning?" -> the last question about the air, asked for that time."""
    left = re.sub(r"\b(and|also|then|so|ok|okay|what|how|about|is|it|the|for|in|on|aur)\b|\W", " ", without_times(text), flags=re.IGNORECASE).strip()
    times = " ".join(match.group(0).strip() for match in _TIME_WORDS.finditer(text))
    if left or not times:
        return None
    for earlier in reversed(recent or []):
        before = plain_english(earlier)
        if outdoor_question(before, timed=True) or re.search(r"\b(aqi|air|pollut\w*|pm\s*2\.?5)\b", before, re.IGNORECASE):
            return f"{without_times(before).rstrip('?.! ')} {times}"
    return None


# --- Times --------------------------------------------------------------------------------------

_PARTS = {"morning": (6, 10), "afternoon": (12, 16), "evening": (17, 20), "night": (20, 23)}
_TIME_WORDS = re.compile(
    r"\b(?:on |in |by |at )?(?:the )?(?:(?:the )?day after tomorrow|tomorrow|tonight|today|this)?\s*(?:early |late )?(?:in the |at )?(?:morning|afternoon|evening|night)\b"
    r"|\b(?:on |this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day\b(?:\s+(?:morning|afternoon|evening|night))?|\b(?:this |on the )?weekend\b"
    r"|\b(?:the )?day after tomorrow\b|\b(?:tomorrow|tonight|today|right now)\b|\b(?:at |around |by )?\d{1,2}(?::\d\d)?\s*(?:am|pm|o'?clock)\b", re.IGNORECASE)


def without_times(text: str) -> str:
    return re.sub(r"\s+", " ", _TIME_WORDS.sub(" ", text)).strip()


def asked_time(text: str, now: datetime) -> dict | None:
    """The stretch of time a question is about, or None when it gives no time. Hours are local."""
    low = text.lower()
    day = 2 if "day after tomorrow" in low else 1 if "tomorrow" in low else 0
    part = "night" if "tonight" in low else next((name for name in _PARTS if re.search(rf"\b{name}\b", low)), None)
    named = re.search(r"\b(mon|tues|wednes|thurs|fri|satur|sun)day\b", low)
    if day == 0 and (named or "weekend" in low):
        weekday = ("mon", "tues", "wednes", "thurs", "fri", "satur", "sun").index(named.group(1)) if named else 5
        day = 0 if not named and now.weekday() == 6 else (weekday - now.weekday()) % 7
        day += 7 if day < 7 and re.search(r"\bnext (\w+day|weekend)\b", low) else 0
    clock = re.search(r"\b(\d{1,2})(?::\d\d)?\s*(am|pm)\b", low)
    if clock and 1 <= int(clock.group(1)) <= 12:
        hour = int(clock.group(1)) % 12 + (12 if clock.group(2) == "pm" else 0)
        first, last, part = hour, hour, None
    elif part:
        first, last = _PARTS[part]
    elif day or named:
        first, last = 7, 20
    else:
        return None
    if day == 0 and now.hour > last:
        day = 1           # "this morning" asked in the afternoon can only usefully mean the next one
    date = (now + timedelta(days=day)).date()
    return {"date": date, "first": first, "last": last, "day": day, "part": part, "clock": bool(clock)}


# --- Going outdoors and health ------------------------------------------------------------------

WHO = (("asthma", r"\b(asthma\w*|inhaler|wheez\w*)\b"), ("lungs", r"\b(copd|bronchitis|lungs?|breathing)\b"), ("heart", r"\b(heart|cardiac)\b"), ("pregnant", r"\bpregnan\w*\b"),
       ("children", r"\b(child|children|kids?|baby|babies|toddler|infant)\b"), ("elderly", r"\b(elderly|old(er)? (people|person|man|woman)|senior|grand(father|mother|parents?|pa|ma))\b"))
_OUTDOORS = r"\b(picnic|kite|cricket|football|badminton|sports?|playground|park)\b|\bopen\b.{0,12}\bwindows?\b|\bclothes\b.{0,15}\b(outside|out)\b|(go(ing)?|step(ping)?|be(ing)?|stay(ing)?|play(ing)?|walk(ing)?|run(ning)?|jog(ging)?|exercis(e|ing)|cycl(e|ing))\b[^?.]{0,25}\b(outside|outdoors?|out)|\b(morning|evening) walk|\bfor an? (run|walk|jog|ride)\b|\b(jog|jogging|exercise|outdoors?)\b"


def outdoor_question(text: str, timed: bool = False) -> dict | None:
    """Someone asking whether the air is all right to go out in, for themselves or for a person at risk."""
    who = next((name for name, pattern in WHO if re.search(pattern, text, re.IGNORECASE)), None)
    asks = re.search(r"\b(safe|okay|ok|good|fine|can|should|shall|bad|harmful|risky)\b", text, re.IGNORECASE)
    outside = re.search(_OUTDOORS, text, re.IGNORECASE)
    if (who and (asks or outside)) or (outside and (asks or timed)):
        return {"who": who}
    return None


# --- Bike or metro? -----------------------------------------------------------------------------

# Least road air and least effort first.
MODES = (("metro", r"metro"), ("car", r"car|cab|taxi"), ("bus", r"bus"), ("auto", r"auto|e-?rickshaw|rickshaw"), ("bike", r"motor ?(?:bike|cycle)|bike|scooter|scooty|two[- ]wheeler"), ("cycle", r"bicycle|cycle|cycling"), ("walk", r"walk|walking|on foot"))


def travel_choice(text: str, translated: bool = False) -> list[str]:
    """The ways to travel that a question asks to choose between, best for the lungs first. Empty when it is not such a question."""
    low = text.lower()
    found = [name for name, pattern in MODES if re.search(rf"\b(?:{pattern})s?\b", low)]
    choosing = translated or re.search(r"\b(or|vs\.?|versus|ya|better|best|safer|healthier|should)\b", low)
    if len(found) == 1:       # "Is the metro all right for asthma?"; a walk is a question about going out
        asks = re.search(r"\b(safe|okay|ok|good|fine|can|should|better|bad)\b", low)
        return found if asks and who_in(text) and found[0] not in ("walk", "cycle") else []
    return found if choosing else []


def who_in(text: str) -> str | None:
    return next((name for name, pattern in WHO if re.search(pattern, text, re.IGNORECASE)), None)


MODE_WORDS = {
    "en": {"metro": "the metro", "car": "a car", "bus": "a bus", "auto": "an auto", "bike": "a bike", "cycle": "a bicycle", "walk": "walking"},
    "hi": {"metro": "मेट्रो", "car": "कार", "bus": "बस", "auto": "ऑटो", "bike": "बाइक", "cycle": "साइकिल", "walk": "पैदल"},
}
MODE_WHY = {
    "en": {"metro": "You are off the road and don’t have to exert yourself.", "car": "Keep the windows shut and the air on recirculate.", "bus": "A seat away from the door keeps you out of most of the exhaust, and there is no effort."},
    "hi": {"metro": "आप सड़क के धुएँ से दूर रहते हैं और मेहनत भी नहीं होती।", "car": "खिड़कियाँ बंद रखें और एसी की हवा अंदर ही घूमने दें।", "bus": "दरवाज़े से दूर बैठें तो धुआँ कम लगता है, और मेहनत नहीं होती।"},
}
POLLUTANT = {"en": {"O3": "ozone", "NO2": "nitrogen dioxide (NO₂)", "SO2": "sulphur dioxide (SO₂)", "CO": "carbon monoxide"}, "hi": {"O3": "ओज़ोन", "NO2": "NO₂", "SO2": "SO₂", "CO": "कार्बन मोनोऑक्साइड"}}
MONTHS = {"en": "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), "hi": "जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर".split()}


def day_label(lang: str, date) -> str:
    return f"{date.day} {MONTHS[lang][date.month - 1]}"


# --- What the assistant says --------------------------------------------------------------------

BANDS = ("Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe")
WORDS = {
    "hi": {
        "Good": "अच्छी", "Satisfactory": "संतोषजनक", "Moderate": "मध्यम", "Poor": "ख़राब", "Very Poor": "बहुत ख़राब", "Severe": "गंभीर",
        "Low": "कम", "High": "ज़्यादा", "Heavy": "भारी जाम", "Slow": "धीमा", "Closed": "बंद",
        "Accident": "दुर्घटना", "Waterlogging": "जलभराव", "Road damage": "सड़क की ख़राबी", "Broken signal": "ख़राब सिग्नल", "Traffic jam": "जाम", "Street light not working": "बंद स्ट्रीट लाइट", "Open manhole": "खुला मैनहोल", "Garbage on the road": "सड़क पर कचरा", "Fallen tree": "गिरा हुआ पेड़",
        "Air quality · Copernicus CAMS model": "वायु गुणवत्ता · Copernicus CAMS मॉडल", "Live speeds · TomTom": "लाइव रफ़्तार · TomTom", "Routes · OpenStreetMap": "रास्ते · OpenStreetMap",
        "submitted": "मिल गई, जाँच बाकी है", "reviewing": "देखी जा रही है", "verified": "शहर की टीम ने पुष्टि की", "resolved": "ठीक हो गई", "dismissed": "बिना कार्रवाई बंद",
    },
    "en": {"submitted": "received, waiting for review", "reviewing": "being looked at", "verified": "confirmed by the city team", "resolved": "fixed", "dismissed": "closed without action"},
}
ADVICE_HI = (
    "हवा साफ़ है। बाहर की कोई भी गतिविधि ठीक है।", "ज़्यादातर लोगों के लिए ठीक है। बहुत संवेदनशील लोगों को हल्की तकलीफ़ हो सकती है।",
    "दमा, फेफड़े या दिल के मरीज़, बच्चे और बुज़ुर्ग बाहर ज़्यादा मेहनत न करें।", "बाहर लंबी या भारी कसरत कम करें। दमा या दिल के मरीज़ हो सके तो घर में रहें और दवा पास रखें।",
    "बाहर कसरत न करें। बाहर N95 मास्क पहनें। बच्चे, बुज़ुर्ग और फेफड़े या दिल के मरीज़ घर में रहें।", "खिड़कियाँ बंद करके घर में रहें। बहुत ज़रूरी हो तभी N95 मास्क पहनकर निकलें। सीने में दर्द या साँस की तकलीफ़ हो तो तुरंत इलाज लें।",
)
WHO_WORDS = {
    "en": {"asthma": "someone with asthma", "lungs": "someone with breathing trouble", "heart": "someone with a heart condition", "pregnant": "a pregnant woman", "children": "children", "elderly": "an older person"},
    "hi": {"asthma": "दमा के मरीज़", "lungs": "साँस के मरीज़", "heart": "दिल के मरीज़", "pregnant": "गर्भवती महिला", "children": "बच्चों", "elderly": "बुज़ुर्ग"},
}
AT_RISK = {
    "en": ("The air should be fine for {who}.", "A normal outing should be fine for {who}. Slow down if there is coughing or chest tightness.",
           "Keep it short and easy for {who}. A gentle walk is better than exercise, and an N95 mask helps.", "It is better for {who} to stay in. If the trip can’t wait, keep it short and wear an N95 mask.",
           "Not a good idea for {who}. Stay indoors if at all possible.", "Not safe for {who}. Stay indoors with the windows shut."),
    "hi": ("{who} के लिए हवा ठीक रहनी चाहिए।", "{who} के लिए सामान्य रूप से बाहर जाना ठीक रहना चाहिए। खाँसी या सीने में जकड़न हो तो रुक जाएँ।",
           "{who} के लिए बाहर का समय छोटा और हल्का रखें। कसरत से बेहतर धीमी सैर है, और N95 मास्क मदद करता है।", "{who} के लिए घर में रहना बेहतर है। जाना ज़रूरी हो तो कम समय के लिए और N95 मास्क पहनकर जाएँ।",
           "{who} के लिए बाहर जाना ठीक नहीं है। हो सके तो घर में ही रहें।", "{who} के लिए बाहर जाना सुरक्षित नहीं है। खिड़कियाँ बंद करके घर में रहें।"),
}
TEXT = {
    "en": {
        "help": "I can help with four things:\n\n• **Routes** – “from Charbagh to Hazratganj”\n• **Traffic** – “traffic near Gomti Nagar”\n• **Air quality** – “how is the air in Lucknow?” or “is it safe to go out tomorrow morning?”\n• **Road problems** – “report a pothole near Alambagh”",
        "no_report": "I can't find a report with the number **{ref}**. Please check it and try again.",
        "report_status": "Report **{ref}** is **{status}**: {meaning}.\n\n{title}", "team_note": "\nNote from the city team: {note}",
        "report_where": "I can file that. **Where is it?** Type the place, for example “Alambagh, Lucknow”, or use your location.", "report_offer": "I can pass this on to the city team: **{problem}{near}**. Nothing is sent until you say so.", "report_what": "What is the problem, and where? For example: “report a pothole near Alambagh”.", "report_cant": "I can only pass on road problems: potholes, accidents, waterlogging, broken signals or street lights, jams, garbage and fallen trees.",
        "emergency_report": "\n\nTo tell the city team about the road as well, send them a report.", "near_start": "Near which place? Type it, or use your location.", "near_list": "**Nearest {what} to {place}**\n{items}\nFrom OpenStreetMap. Please call ahead to check that it is open.", "near_busy": "I couldn’t get the map of {what} near {place} right now. Please try again in a minute, or search in Google Maps.", "near_none": "The map shows no {what} within 2.5 km of {place}.", "near_item": "• {name}, {km}",
        "noted": "Noted, I’ll keep that in mind in this chat. Try “bike or metro?” or “is it safe to go out tomorrow morning?”.", "compare": "**{best} has the cleaner air now.**", "compare_same": "**The air is about the same.**", "compare_item": "• {place}: AQI {aqi} ({band})", "why_air": "**Air in {place} now: AQI {aqi} ({band}), mostly {main}.**\nI can’t see the exact source. In north India, winter air is often bad because cold, still air traps smoke, exhaust and dust near the ground.",
        "traffic_now_only": "I can only see traffic right now, not a forecast. This is how it is now.", "no_fare": "I don’t have bus routes or timetables. Here is the trip by road; the Metro & bus page lists bus stops near you.", "unsure": "Sorry, I didn’t understand that.\n\n", "if_urgent": "In an emergency, call **112**.\n\n",
        "report_saved": "Your report is saved: **{problem} near {place}**.\n\nYour report number is **{ref}**. Ask me “status of {ref}” any time.",
        "emergency": "**If anyone is hurt, call 112 now.** This report does not alert the police or an ambulance.\n\n",
        "metro": "Open **Metro & bus** in the menu: pick your first and last metro station and it shows the lines, changes and time. It covers the Delhi and Lucknow metro, and lists bus stops near you.",
        "not_found_route": "I couldn't find **{names}** on the map. Try adding the city, for example “{first}, Lucknow”.", "or": " or ",
        "ask_both": "Where would you like to go? Tell me both places, for example **“from Charbagh to Hazratganj”**.", "ask_start": "Where are you starting from? For example: **“from Charbagh to {end}”**.",
        "your_location": "your location", "your_destination": "your destination",
        "no_route": "The route service isn't answering right now, so I can't give you a route from {start} to {end}. It is about {km} km in a straight line. Please try again in a minute.",
        "driving": "by road", "walking": "on foot", "cycling": "by bicycle", "fastest": "Fastest {how}: **{km} km, about {time}**", "co2": ", roughly {kg} kg CO₂ {vehicle}.", "by_car": "by petrol car", "by_two_wheeler": "by two-wheeler", "by_auto": "by CNG auto", "by_e_rickshaw": "by e-rickshaw", "other_route": "• Alternative {n}: {km} km, about {time}",
        "air_there": "Air at your destination: AQI **{aqi}** ({band}).", "route_note": "These times don't include live traffic. Open the Route planner to see the map.",
        "not_found_place": "I couldn't find **{name}** on the map. Try a nearby landmark or add the city.", "ask_place": "Which place? For example **“air quality in Lucknow”** or **“traffic near India Gate”**. You can also turn on location.",
        "traffic": "**Traffic near {place}: {level}**\n", "road": "• {road}: {status}, {speed} km/h (usually {usual})", "road_closed": "• {road}: {status}", "roads_ok": "All {n} roads I checked are moving normally.", "no_traffic": "I can't see live traffic near {place} right now. {note}",
        "air": "**Air near {place}: AQI {aqi} ({band})**\n{advice}", "later": "\nExpected in 6 hours: {aqi} ({band}).", "no_air": "I can't get air quality for {place} right now. Please try again in a minute.",
        "outlook": "**{place}, {when} ({date}): AQI about {aqi} ({band})**\nMostly from {main}. PM2.5 should be about {pm25} µg/m³ in those hours.\n{verdict}", "outlook_pm": "**{place}, {when} ({date}): AQI about {aqi} ({band})**\nMostly from PM2.5, about {pm25} µg/m³ in those hours.\n{verdict}",
        "coming": "\nIf you meant {when} ({date}), just a few hours away: AQI about {aqi} ({band}), mostly from {main}.",
        "choice_air": "Air in {place} now: AQI {aqi} ({band}).", "choice_at_risk": "**For {who}, {best} is the better choice.** {why}", "choice_dirty": "**Take {best} today.** {why}", "choice_fine": "**The air is fine for any of these today.** Pick by time and cost.",
        "choice_only_ok": "**{best} is a sensible choice for {who}.** {why}", "choice_open_ok": "**The air is fine for {who} on {best} today.** I can only judge the air, not whether riding is safe.", "choice_only_bad": "**{best} is not a good idea for {who} in this air.** A closed vehicle keeps you out of the road fumes.",
        "choice_other": "With {others} you are in the exhaust for the whole trip.", "choice_mask": "Wear an N95 mask for the part outdoors.", "choice_earlier": "You mentioned {who} earlier, so I kept that in mind.", "choice_road": "By road it is {km} km, about {time} without traffic.", "choice_metro": "For stations and time, ask “metro from Charbagh to Hazratganj”.", "no_metro": "{place} has no metro.", "worse_then": "\nThe air at that time looks worse than the day’s average, so I have been careful here.", "best_time": "**Best time {when}: around {hour}.** The air should be at its cleanest then.\n\n", "too_far": "I have the air forecast for today and the next two days only. Ask me again closer to the day.", "cleanest": "\nCleanest hour: {hour}.",
        "health_note": "\nThis is about the air only. Follow the doctor's advice, keep any prescribed inhaler or medicine close, and call 112 if breathing becomes hard.", "general_note": "\nThis is about the air only.",
        "now": "right now", "mins": "{m} min", "hours": "{h} h {m} min",
    },
    "hi": {
        "help": "मैं चार चीज़ों में मदद कर सकता हूँ:\n\n• **रास्ता** – “चारबाग से हज़रतगंज”\n• **यातायात** – “गोमती नगर में ट्रैफ़िक”\n• **हवा** – “लखनऊ की हवा कैसी है?” या “क्या कल सुबह बाहर जाना ठीक है?”\n• **सड़क की समस्या** – “आलमबाग के पास गड्ढे की शिकायत”",
        "no_report": "**{ref}** नंबर की कोई शिकायत नहीं मिली। नंबर जाँचकर फिर कोशिश करें।",
        "report_status": "शिकायत **{ref}**: **{meaning}**।\n\n{title}", "team_note": "\nशहर की टीम का संदेश: {note}",
        "report_where": "मैं यह शिकायत दर्ज कर सकता हूँ। **यह कहाँ है?** जगह लिखें, जैसे “आलमबाग, लखनऊ”, या अपनी लोकेशन दें।", "report_offer": "मैं यह बात शहर की टीम तक पहुँचा सकता हूँ: **{problem}{near}**। आपके कहने पर ही भेजूँगा।", "report_what": "क्या समस्या है और कहाँ? जैसे: “आलमबाग के पास गड्ढे की शिकायत”।", "report_cant": "मैं सिर्फ़ सड़क की समस्याएँ भेज सकता हूँ: गड्ढा, दुर्घटना, जलभराव, ख़राब सिग्नल या स्ट्रीट लाइट, जाम, कचरा और गिरे पेड़।",
        "emergency_report": "\n\nसड़क की जानकारी शहर की टीम को भी देनी हो तो शिकायत भेजें।", "near_start": "किस जगह के पास? नाम लिखें या अपनी लोकेशन दें।", "near_list": "**{place} के सबसे पास: {what}**\n{items}\nजानकारी OpenStreetMap से है। जाने से पहले फ़ोन करके पूछ लें कि खुला है या नहीं।", "near_busy": "{place} के पास {what} का नक़्शा अभी नहीं मिल रहा। एक मिनट बाद फिर कोशिश करें, या Google Maps में देखें।", "near_none": "{place} के 2.5 किमी में नक़्शे पर कोई {what} नहीं मिला।", "near_item": "• {name}, {km}",
        "noted": "ठीक है, इस बातचीत में ध्यान रखूँगा। पूछें: “बाइक या मेट्रो?” या “क्या कल सुबह बाहर जाना ठीक है?”", "compare": "**अभी {best} की हवा ज़्यादा साफ़ है।**", "compare_same": "**दोनों जगह हवा लगभग एक जैसी है।**", "compare_item": "• {place}: AQI {aqi} ({band})", "why_air": "**{place} की हवा अभी: AQI {aqi} ({band}), सबसे बड़ा कारण {main}।**\nठीक-ठीक स्रोत मुझे नहीं दिखता। उत्तर भारत में सर्दियों में ठंडी, रुकी हुई हवा धुआँ और धूल ज़मीन के पास रोक लेती है।",
        "traffic_now_only": "मैं सिर्फ़ अभी का ट्रैफ़िक देख सकता हूँ, आगे का अनुमान नहीं। अभी ऐसा है:", "no_fare": "मेरे पास बस के रूट या समय नहीं हैं। सड़क का रास्ता यह है; बस स्टॉप “मेट्रो और बस” पेज पर हैं।", "unsure": "माफ़ करें, समझ नहीं पाया।\n\n", "if_urgent": "आपात स्थिति में **112** पर फ़ोन करें।\n\n",
        "report_saved": "आपकी शिकायत दर्ज हो गई: **{problem}, {place} के पास**।\n\nशिकायत नंबर **{ref}** है। इसे सँभालकर रखें।",
        "emergency": "**कोई घायल है तो अभी 112 पर फ़ोन करें।** यह शिकायत पुलिस या एम्बुलेंस तक नहीं पहुँचती।\n\n",
        "metro": "मेन्यू में **मेट्रो और बस** खोलें: पहला और आख़िरी स्टेशन चुनें, लाइन, बदलाव और समय दिख जाएगा। इसमें दिल्ली और लखनऊ मेट्रो हैं, और आपके पास के बस स्टॉप भी।",
        "not_found_route": "**{names}** नक़्शे पर नहीं मिला। शहर का नाम भी लिखें, जैसे “{first}, लखनऊ”।", "or": " या ",
        "ask_both": "कहाँ जाना है? दोनों जगहें बताएँ, जैसे **“चारबाग से हज़रतगंज”**।", "ask_start": "आप कहाँ से चलेंगे? जैसे: **“चारबाग से {end}”**।",
        "your_location": "आपकी जगह", "your_destination": "आपकी मंज़िल",
        "no_route": "रास्ते की सेवा अभी जवाब नहीं दे रही, इसलिए {start} से {end} का रास्ता नहीं बता सकता। सीधी दूरी लगभग {km} किमी है। एक मिनट बाद फिर कोशिश करें।",
        "driving": "सड़क से", "walking": "पैदल", "cycling": "साइकिल से", "fastest": "सबसे तेज़, {how}: **{km} किमी, लगभग {time}**", "co2": ", {vehicle} से लगभग {kg} किलो CO₂।", "by_car": "पेट्रोल कार", "by_two_wheeler": "दोपहिया", "by_auto": "CNG ऑटो", "by_e_rickshaw": "ई-रिक्शा", "other_route": "• दूसरा रास्ता {n}: {km} किमी, लगभग {time}",
        "air_there": "मंज़िल पर हवा: AQI **{aqi}** ({band})।", "route_note": "इस समय में अभी का ट्रैफ़िक शामिल नहीं है। नक़्शा देखने के लिए “रास्ता खोजें” पेज खोलें।",
        "not_found_place": "**{name}** नक़्शे पर नहीं मिला। पास की कोई जानी-पहचानी जगह या शहर का नाम लिखें।", "ask_place": "किस जगह के लिए? जैसे **“लखनऊ की हवा कैसी है?”** या **“इंडिया गेट के पास ट्रैफ़िक”**।",
        "traffic": "**{place} के पास यातायात: {level}**\n", "road": "• {road}: {status}, {speed} किमी/घंटा (आम तौर पर {usual})", "road_closed": "• {road}: {status}", "roads_ok": "जिन {n} सड़कों को देखा, सब पर गाड़ियाँ आराम से चल रही हैं।", "no_traffic": "{place} के पास का लाइव ट्रैफ़िक अभी नहीं दिख रहा। थोड़ी देर बाद फिर पूछें।",
        "air": "**{place} की हवा: AQI {aqi} ({band})**\n{advice}", "later": "\n6 घंटे बाद का अनुमान: {aqi} ({band})।", "no_air": "{place} की हवा की जानकारी अभी नहीं मिल रही। एक मिनट बाद फिर कोशिश करें।",
        "outlook": "**{place}, {when} ({date}): AQI लगभग {aqi} ({band})**\nसबसे बड़ा कारण {main}। उन घंटों में PM2.5 लगभग {pm25} µg/m³ रहेगा।\n{verdict}", "outlook_pm": "**{place}, {when} ({date}): AQI लगभग {aqi} ({band})**\nसबसे बड़ा कारण PM2.5, उन घंटों में लगभग {pm25} µg/m³।\n{verdict}",
        "coming": "\nअगर आपका मतलब {when} ({date}) से है, जो कुछ ही घंटे दूर है: AQI लगभग {aqi} ({band}), सबसे बड़ा कारण {main}।",
        "choice_air": "{place} की हवा अभी: AQI {aqi} ({band})।", "choice_at_risk": "**{who} के लिए {best} बेहतर है।** {why}", "choice_dirty": "**आज {best} बेहतर है।** {why}", "choice_fine": "**आज की हवा में ये सभी ठीक हैं।** समय और ख़र्च देखकर चुनें।",
        "choice_only_ok": "**{who} के लिए {best} ठीक है।** {why}", "choice_open_ok": "**आज की हवा {who} के लिए {best} पर ठीक है।** मैं सिर्फ़ हवा के बारे में बता सकता हूँ, चलाना सुरक्षित है या नहीं, यह नहीं।", "choice_only_bad": "**इस हवा में {who} के लिए {best} ठीक नहीं है।** बंद गाड़ी में सड़क का धुआँ कम लगता है।",
        "choice_other": "{others} पर पूरे रास्ते धुआँ लगता है।", "choice_mask": "बाहर के हिस्से में N95 मास्क पहनें।", "choice_earlier": "आपने पहले {who} की बात बताई थी, इसलिए ध्यान में रखी।", "choice_road": "सड़क से {km} किमी, बिना ट्रैफ़िक लगभग {time}।", "choice_metro": "स्टेशन और समय के लिए पूछें: “चारबाग से हज़रतगंज मेट्रो”।", "no_metro": "{place} में मेट्रो नहीं है।", "worse_then": "\nउस समय की हवा दिन के औसत से ख़राब दिख रही है, इसलिए सलाह थोड़ी सावधानी वाली है।", "best_time": "**{when} सबसे अच्छा समय: {hour} के आसपास।** तब हवा सबसे साफ़ रहने का अनुमान है।\n\n", "too_far": "मेरे पास आज और अगले दो दिन की हवा का ही अनुमान है। उस दिन के क़रीब फिर पूछें।", "cleanest": "\nसबसे साफ़ समय: {hour}।",
        "health_note": "\nयह सिर्फ़ हवा के बारे में है। डॉक्टर की सलाह मानें, दिया गया इन्हेलर या दवा पास रखें, और साँस लेने में ज़्यादा तकलीफ़ हो तो 112 पर फ़ोन करें।", "general_note": "\nयह सिर्फ़ हवा के बारे में है।",
        "now": "अभी", "mins": "{m} मिनट", "hours": "{h} घंटे {m} मिनट",
    },
}


def word(lang: str, text: str) -> str:
    return WORDS[lang].get(text, text if lang == "hi" else text)


def place_word(lang: str, name: str) -> str:
    return CITY_HINDI.get(name, name) if lang == "hi" else name


def advice(lang: str, category: str, english: str | None) -> str:
    return ADVICE_HI[BANDS.index(category)] if lang == "hi" and category in BANDS else (english or "")


def hour_label(lang: str, hour: int) -> str:
    if lang == "hi":
        return f"{'रात' if hour < 4 or hour >= 20 else 'सुबह' if hour < 12 else 'दोपहर' if hour < 16 else 'शाम'} {hour % 12 or 12} बजे"
    return f"{hour % 12 or 12} {'am' if hour < 12 else 'pm'}"


def when_label(lang: str, when: dict | None) -> str:
    if when is None:
        return TEXT[lang]["now"]
    days = {"en": ("today", "tomorrow", "the day after tomorrow"), "hi": ("आज", "कल", "परसों")}[lang]
    parts = {"en": {"morning": "morning", "afternoon": "afternoon", "evening": "evening", "night": "night"}, "hi": {"morning": "सुबह", "afternoon": "दोपहर", "evening": "शाम", "night": "रात"}}[lang]
    day = days[when["day"]]
    if when["clock"]:
        return f"{day} {hour_label(lang, when['first'])}"
    if when["part"] is None:
        return day
    if lang == "en" and when["day"] == 0:
        return "tonight" if when["part"] == "night" else f"this {parts[when['part']]}"
    return f"{day} {parts[when['part']]}"


def outdoor_verdict(lang: str, band: int, who: str | None) -> str:
    if who:
        return AT_RISK[lang][band].format(who=WHO_WORDS[lang][who])
    from app.services.cpcb_aqi import ADVICE
    return ADVICE_HI[band] if lang == "hi" else ADVICE[band]
