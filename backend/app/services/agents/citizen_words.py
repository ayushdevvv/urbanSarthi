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
    "चारबाग": "charbagh", "चारबाग रेलवे स्टेशन": "charbagh", "चारबाग स्टेशन": "charbagh", "हजरतगंज": "hazratganj", "गोमती नगर": "gomti nagar", "गोमतीनगर": "gomti nagar", "आलमबाग": "alambagh", "अमीनाबाद": "aminabad",
    "इंदिरा नगर": "indira nagar lucknow", "इंदिरानगर": "indira nagar lucknow", "बडा इमामबाडा": "bara imambara", "लखनऊ एयरपोर्ट": "lucknow airport", "लखनऊ हवाई अड्डा": "lucknow airport",
    "इंडिया गेट": "india gate", "कनॉट प्लेस": "connaught place", "आनंद विहार": "anand vihar", "कश्मीरी गेट": "kashmere gate", "अक्षरधाम": "akshardham", "हौज खास": "hauz khas", "एम्स": "aiims",
    "नई दिल्ली रेलवे स्टेशन": "new delhi railway station", "पणजी": "panaji", "मडगांव": "margao", "कलंगुट": "calangute",
}
CITY_HINDI = {"Lucknow": "लखनऊ", "Delhi": "दिल्ली", "New Delhi": "नई दिल्ली", "Delhi NCR": "दिल्ली एनसीआर", "Kanpur": "कानपुर", "Goa": "गोवा", "Mumbai": "मुंबई", "Bengaluru": "बेंगलुरु", "Jaipur": "जयपुर", "your area": "आपके इलाक़े"}

_MEANINGS = (      # (what the person may write, what it means here)
    ("air", r"हवा|वायु|प्रदूषण|एक्यूआई|धुआं|धुंध|मास्क|\bhawa\b|\bpradu?o?o?shan\b"),
    ("traffic", r"ट्रैफिक|ट्रेफिक|यातायात|जाम\b|भीड"),
    ("asthma", r"अस्थमा|दमा\b|\bdama\b"), ("breathing", r"सांस|साँस|फेफड|\bsaans\b"), ("heart", r"दिल की|दिल के मरीज|हृदय"), ("elderly", r"बुजुर्ग|बूढ|दादा|दादी|नाना|नानी"), ("children", r"बच्च|शिशु|\bbach+[aeo]n?\b"), ("pregnant", r"गर्भवती"),
    ("go out", r"बाहर|टहल|सैर|दौडने|व्यायाम|कसरत|\bbahar\b"), ("safe", r"सुरक्षित|ठीक (रहेगा|है|होगा)"),
    ("metro", r"मेट्रो"), ("bus", r"\bबस\b(?! से)"), ("report", r"शिकायत|रिपोर्ट"),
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
 kya hai hain ho kaisi kaisa kaise abhi aaj kal subah shaam raat mujhe mere meri papa mummy bahar hawa traffic aqi pradushan batao jana paas ghar air""".split())
_HINGLISH = re.compile(r"\b(hai|hain|kaisi|kaise|kaisa|hawa|pradushan|rasta|raasta|jana|jaana|jaun|jaaye|kitna|batao)\b", re.IGNORECASE)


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
    if "go out" in meanings and "safe" not in meanings:
        meanings.append("safe")
    when = " ".join(english for english, pattern in _TIMES if _search(pattern, text))
    when = when.replace("day after tomorrow tomorrow", "day after tomorrow")
    wanted = re.sub(r"(मेट्रो|बस|कार|बाइक|ट्रेन|साइकिल|metro|bus|car|bike) (से|se)\b", " ", text)
    trip = re.search(r"(?:^|[\s,])((?:[^\s,?।]+ ){0,4}?[^\s,?।]+) (?:से|se) ((?:[^\s,?।]+ ?){1,5})", wanted)
    if trip and not {"report", "asthma", "safe"} & set(meanings):
        end = []
        for word in trip.group(2).split():
            if word in _JOIN or word in _NOT_A_PLACE or re.match(r"(जा|पहुंच|पहुँच|रास्त|मार्ग|दूर|कितन|जल्दी|ja|pahu|ras|raas|kitn)", word):
                break
            end.append(word)
        start = trip.group(1).split()
        while start and start[0] in _NOT_A_PLACE:
            start.pop(0)
        if start and end:
            how = " on foot" if "on foot" in meanings else " cycle" if "cycle" in meanings else ""
            return f"{'metro ' if 'metro' in meanings else ''}from {_place_name(start)} to {_place_name(end)}{how}"
    place = _place_before_joiner(text)
    if not meanings and not place:
        return question
    if place and place in meanings:
        place = None
    return " ".join([*meanings, when, f"near {place}" if place else ""]).strip()


# --- Times --------------------------------------------------------------------------------------

_PARTS = {"morning": (6, 10), "afternoon": (12, 16), "evening": (17, 20), "night": (20, 23)}
_TIME_WORDS = re.compile(
    r"\b(?:on |in |by |at )?(?:the )?(?:(?:the )?day after tomorrow|tomorrow|tonight|today|this)?\s*(?:early |late )?(?:in the |at )?(?:morning|afternoon|evening|night)\b"
    r"|\b(?:the )?day after tomorrow\b|\b(?:tomorrow|tonight|today|right now)\b|\b(?:at |around |by )?\d{1,2}(?::\d\d)?\s*(?:am|pm|o'?clock)\b", re.IGNORECASE)


def without_times(text: str) -> str:
    return re.sub(r"\s+", " ", _TIME_WORDS.sub(" ", text)).strip()


def asked_time(text: str, now: datetime) -> dict | None:
    """The stretch of time a question is about, or None when it gives no time. Hours are local."""
    low = text.lower()
    day = 2 if "day after tomorrow" in low else 1 if "tomorrow" in low else 0
    part = "night" if "tonight" in low else next((name for name in _PARTS if re.search(rf"\b{name}\b", low)), None)
    clock = re.search(r"\b(\d{1,2})(?::\d\d)?\s*(am|pm)\b", low)
    if clock and 1 <= int(clock.group(1)) <= 12:
        hour = int(clock.group(1)) % 12 + (12 if clock.group(2) == "pm" else 0)
        first, last, part = hour, hour, None
    elif part:
        first, last = _PARTS[part]
    elif day:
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
_OUTDOORS = r"(go(ing)?|step(ping)?|be(ing)?|stay(ing)?|play(ing)?|walk(ing)?|run(ning)?|jog(ging)?|exercis(e|ing)|cycl(e|ing))\b[^?.]{0,25}\b(outside|outdoors?|out)|\b(morning|evening) walk|\bfor an? (run|walk|jog|ride)\b|\b(jog|jogging|exercise|outdoors?)\b"


def outdoor_question(text: str) -> dict | None:
    """Someone asking whether the air is all right to go out in, for themselves or for a person at risk."""
    who = next((name for name, pattern in WHO if re.search(pattern, text, re.IGNORECASE)), None)
    asks = re.search(r"\b(safe|okay|ok|good|fine|can|should|shall|bad|harmful|risky)\b", text, re.IGNORECASE)
    outside = re.search(_OUTDOORS, text, re.IGNORECASE)
    if (who and (asks or outside)) or (asks and outside):
        return {"who": who}
    return None


# --- What the assistant says --------------------------------------------------------------------

BANDS = ("Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe")
WORDS = {
    "hi": {
        "Good": "अच्छी", "Satisfactory": "संतोषजनक", "Moderate": "मध्यम", "Poor": "ख़राब", "Very Poor": "बहुत ख़राब", "Severe": "गंभीर",
        "Low": "कम", "High": "ज़्यादा", "Heavy": "भारी जाम", "Slow": "धीमा", "Closed": "बंद",
        "Accident": "दुर्घटना", "Waterlogging": "जलभराव", "Road damage": "सड़क की ख़राबी", "Broken signal": "ख़राब सिग्नल", "Traffic jam": "जाम",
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
        "report_where": "I can file that. Where is the {problem}? For example: “report {problem} near Alambagh, Lucknow”.",
        "report_saved": "Your report is saved: **{problem} near {place}**.\n\nYour report number is **{ref}**. Ask me “status of {ref}” any time.",
        "emergency": "**If anyone is hurt, call 112 now.** This report does not alert the police or an ambulance.\n\n",
        "metro": "Open **Metro & bus** in the menu: pick your first and last metro station and it shows the lines, changes and time. It covers the Delhi and Lucknow metro, and lists bus stops near you.",
        "not_found_route": "I couldn't find **{names}** on the map. Try adding the city, for example “{first}, Lucknow”.", "or": " or ",
        "ask_both": "Where would you like to go? Tell me both places, for example **“from Charbagh to Hazratganj”**.", "ask_start": "Where are you starting from? For example: **“from Charbagh to {end}”**.",
        "your_location": "your location", "your_destination": "your destination",
        "no_route": "The route service isn't answering right now, so I can't give you a route from {start} to {end}. It is about {km} km in a straight line. Please try again in a minute.",
        "driving": "by road", "walking": "on foot", "cycling": "by bicycle", "fastest": "Fastest {how}: **{km} km, about {time}**", "co2": ", roughly {kg} kg CO₂ by petrol car.", "other_route": "• Alternative {n}: {km} km, about {time}",
        "air_there": "Air at your destination: AQI **{aqi}** ({band}).", "route_note": "These times don't include live traffic. Open the Route planner to see the map.",
        "not_found_place": "I couldn't find **{name}** on the map. Try a nearby landmark or add the city.", "ask_place": "Which place? For example **“air quality in Lucknow”** or **“traffic near India Gate”**. You can also turn on location.",
        "traffic": "**Traffic near {place}: {level}**\n", "road": "• {road}: {status}, {speed} km/h (usually {usual})", "road_closed": "• {road}: {status}", "roads_ok": "All {n} roads I checked are moving normally.", "no_traffic": "I can't see live traffic near {place} right now. {note}",
        "air": "**Air near {place}: AQI {aqi} ({band})**\n{advice}", "later": "\nExpected in 6 hours: {aqi} ({band}).", "no_air": "I can't get air quality for {place} right now. Please try again in a minute.",
        "outlook": "**{place}, {when}: AQI about {aqi} ({band})**\n{verdict}", "worse_then": "\nThe air at that time looks worse than the day’s average, so I have been careful here.", "cleanest": "\nCleanest hour: {hour}.",
        "health_note": "\nThis is about the air only. Follow the doctor's advice, keep any prescribed inhaler or medicine close, and call 112 if breathing becomes hard.", "general_note": "\nThis is about the air only.",
        "now": "right now", "mins": "{m} min", "hours": "{h} h {m} min",
    },
    "hi": {
        "help": "मैं चार चीज़ों में मदद कर सकता हूँ:\n\n• **रास्ता** – “चारबाग से हज़रतगंज”\n• **यातायात** – “गोमती नगर में ट्रैफ़िक”\n• **हवा** – “लखनऊ की हवा कैसी है?” या “क्या कल सुबह बाहर जाना ठीक है?”\n• **सड़क की समस्या** – “आलमबाग के पास गड्ढे की शिकायत”",
        "no_report": "**{ref}** नंबर की कोई शिकायत नहीं मिली। नंबर जाँचकर फिर कोशिश करें।",
        "report_status": "शिकायत **{ref}**: **{meaning}**।\n\n{title}", "team_note": "\nशहर की टीम का संदेश: {note}",
        "report_where": "मैं यह शिकायत दर्ज कर सकता हूँ। {problem} कहाँ है? जैसे: “आलमबाग, लखनऊ के पास गड्ढे की शिकायत”।",
        "report_saved": "आपकी शिकायत दर्ज हो गई: **{problem}, {place} के पास**।\n\nशिकायत नंबर **{ref}** है। इसे सँभालकर रखें।",
        "emergency": "**कोई घायल है तो अभी 112 पर फ़ोन करें।** यह शिकायत पुलिस या एम्बुलेंस तक नहीं पहुँचती।\n\n",
        "metro": "मेन्यू में **मेट्रो और बस** खोलें: पहला और आख़िरी स्टेशन चुनें, लाइन, बदलाव और समय दिख जाएगा। इसमें दिल्ली और लखनऊ मेट्रो हैं, और आपके पास के बस स्टॉप भी।",
        "not_found_route": "**{names}** नक़्शे पर नहीं मिला। शहर का नाम भी लिखें, जैसे “{first}, लखनऊ”।", "or": " या ",
        "ask_both": "कहाँ जाना है? दोनों जगहें बताएँ, जैसे **“चारबाग से हज़रतगंज”**।", "ask_start": "आप कहाँ से चलेंगे? जैसे: **“चारबाग से {end}”**।",
        "your_location": "आपकी जगह", "your_destination": "आपकी मंज़िल",
        "no_route": "रास्ते की सेवा अभी जवाब नहीं दे रही, इसलिए {start} से {end} का रास्ता नहीं बता सकता। सीधी दूरी लगभग {km} किमी है। एक मिनट बाद फिर कोशिश करें।",
        "driving": "सड़क से", "walking": "पैदल", "cycling": "साइकिल से", "fastest": "सबसे तेज़, {how}: **{km} किमी, लगभग {time}**", "co2": ", पेट्रोल कार से लगभग {kg} किलो CO₂।", "other_route": "• दूसरा रास्ता {n}: {km} किमी, लगभग {time}",
        "air_there": "मंज़िल पर हवा: AQI **{aqi}** ({band})।", "route_note": "इस समय में अभी का ट्रैफ़िक शामिल नहीं है। नक़्शा देखने के लिए “रास्ता खोजें” पेज खोलें।",
        "not_found_place": "**{name}** नक़्शे पर नहीं मिला। पास की कोई जानी-पहचानी जगह या शहर का नाम लिखें।", "ask_place": "किस जगह के लिए? जैसे **“लखनऊ की हवा कैसी है?”** या **“इंडिया गेट के पास ट्रैफ़िक”**।",
        "traffic": "**{place} के पास यातायात: {level}**\n", "road": "• {road}: {status}, {speed} किमी/घंटा (आम तौर पर {usual})", "road_closed": "• {road}: {status}", "roads_ok": "जिन {n} सड़कों को देखा, सब पर गाड़ियाँ आराम से चल रही हैं।", "no_traffic": "{place} के पास का लाइव ट्रैफ़िक अभी नहीं दिख रहा। थोड़ी देर बाद फिर पूछें।",
        "air": "**{place} की हवा: AQI {aqi} ({band})**\n{advice}", "later": "\n6 घंटे बाद का अनुमान: {aqi} ({band})।", "no_air": "{place} की हवा की जानकारी अभी नहीं मिल रही। एक मिनट बाद फिर कोशिश करें।",
        "outlook": "**{place}, {when}: AQI लगभग {aqi} ({band})**\n{verdict}", "worse_then": "\nउस समय की हवा दिन के औसत से ख़राब दिख रही है, इसलिए सलाह थोड़ी सावधानी वाली है।", "cleanest": "\nसबसे साफ़ समय: {hour}।",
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
