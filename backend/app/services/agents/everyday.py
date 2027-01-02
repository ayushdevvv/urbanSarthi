"""Everyday questions that need no live data, or that the app cannot answer: said plainly instead of showing the menu."""
from __future__ import annotations

import re

from app.services.cpcb_aqi import CATEGORIES, category_index

has = lambda pattern, text: bool(re.search(pattern, text, re.IGNORECASE))

_HURT = r"\b(hurt|injur\w*|wounded|bleeding|unconscious|collapsed|dying|heart attack|stroke|not breathing|choking|trapped|drown\w*)\b|\bcan.?t breathe\b"
_FIRE = r"\b(on fire|fire (near|at|in|on|broke)|there is a fire|burning (building|car|house|shop|bus))\b"
_WANT_HELP = r"\b(ambulance|police|fire (brigade|engine|station)|emergency|helpline)\b.{0,25}\b(number|contact|phone|call|helpline)\b|\b(need|call|send|want)\b.{0,15}\b(ambulance|police|help|doctor)\b|^\W*(sos|emergency|ambulance|112|108)\W*$"


def urgent(text: str) -> str | None:
    """"hurt", "fire" or "help" when someone may be in danger now."""
    if has(r"\bhelp\b", text) and has(r"what can you|can you help|help menu", text):
        return None
    return "hurt" if has(_HURT, text) else "fire" if has(_FIRE, text) else "help" if has(_WANT_HELP, text) else None


EMERGENCY = {
    "en": "**Call 112 now** if anyone is hurt or in danger. It reaches police, fire and ambulance anywhere in India. For an ambulance you can also call **108**.\n\nThis app can’t send help.",
    "hi": "**कोई घायल है या ख़तरे में है तो अभी 112 पर फ़ोन करें।** पूरे भारत में इससे पुलिस, फ़ायर ब्रिगेड और एम्बुलेंस मिलती है। एम्बुलेंस के लिए **108** भी है।\n\nयह ऐप मदद नहीं भेज सकता।",
}

# (what the question looks like, English answer, Hindi answer). First match wins.
CITIZEN = (
    (r"\b(urban ?sa+rthi|this (app|site|website|project)|you)\b.*\b(made|built|created|developed)\b|\b(who|team)\b.*\b(made|built|created|developed|behind)\b|\bwhat (is|does)\b.{0,12}\b(urban ?sa+rthi|this (app|site|website))\b", "**UrbanSaarthi** is a student project by Team Navkalp, AKTU Lucknow. It plans road routes, shows live road speeds and air quality, plans Lucknow and Delhi metro trips, and takes reports of road problems.", "**अर्बनसारथी** AKTU लखनऊ की टीम नवकल्प का छात्र प्रोजेक्ट है। यह सड़क के रास्ते, सड़कों की मौजूदा रफ़्तार, हवा की गुणवत्ता और लखनऊ व दिल्ली मेट्रो की यात्रा बताता है, और सड़क की समस्याओं की शिकायत लेता है।"),
    (r"^\W*(ok|okay|fine|cool|nice|good|got it|alright|theek hai|accha)\W*$", "Okay. Ask me any time.", "ठीक है। जब चाहें पूछें।"),
    (r"^\W*(thanks?|thank you|ok thanks|great|dhanyavad|shukriya)\b", "You’re welcome. Ask me any time.", "आपका स्वागत है। जब चाहें पूछें।"),
    (r"\b(weather|rain\w*|fog|temperature|storm|umbrella|humid\w*|sunny)\b", "I don’t have the weather or rain. I can tell you about the air, for example “how is the air tomorrow morning?”", "मेरे पास मौसम या बारिश की जानकारी नहीं है। हवा के बारे में बता सकता हूँ, जैसे “कल सुबह हवा कैसी रहेगी?”"),
    (r"\b(what (is|are)|meaning of|define|explain)\b.{0,12}\bpm\s*2\.?5\b", "**PM2.5** is very fine dust, smaller than 2.5 micrometres. It comes mostly from smoke, vehicle exhaust and burning. It matters because it gets deep into the lungs.", "**PM2.5** बहुत महीन धूल है, 2.5 माइक्रोमीटर से भी छोटी। यह ज़्यादातर धुएँ, गाड़ियों और चीज़ें जलाने से आती है। यह फेफड़ों में गहराई तक पहुँच जाती है।"),
    (r"\b(what (is|are)|meaning of|define|explain)\b.{0,12}\bpm\s*10\b", "**PM10** is dust smaller than 10 micrometres, mostly from roads, soil and construction. It irritates the nose, throat and lungs.", "**PM10** 10 माइक्रोमीटर से छोटी धूल है, ज़्यादातर सड़क, मिट्टी और निर्माण की। इससे नाक, गले और फेफड़ों में जलन होती है।"),
    (r"^\W*(what (is|does)|meaning of|define|explain)( the)? (aqi|air quality index)\b(?!.*\b(in|near|at|now|today)\b)(?!.*\d)", "**AQI** turns several pollutants into one number from 0 to 500. Under 100 is fine for most people, 101 to 200 is Moderate, 201 to 300 is Poor, and above 300 is Very Poor or Severe. This app uses India’s CPCB scale.", "**AQI** कई प्रदूषकों को 0 से 500 के बीच एक नंबर में बताता है। 100 तक ज़्यादातर लोगों के लिए ठीक, 101 से 200 मध्यम, 201 से 300 ख़राब, और 300 से ऊपर बहुत ख़राब या गंभीर। यह ऐप भारत का CPCB पैमाना इस्तेमाल करता है।"),
    (r"\b(fares?|cheapest|ticket price|how much (is|does|will) .*(auto|cab|taxi|metro|bus|ticket))\b", "I don’t have fares. The metro operator’s site or a cab app will show them. For the distance and time, ask “from Charbagh to Hazratganj”.", "मेरे पास किराए की जानकारी नहीं है। मेट्रो की वेबसाइट या कैब ऐप पर देखें। दूरी और समय के लिए पूछें: “चारबाग से हज़रतगंज”।"),
    (r"\bparking\b", "I don’t have parking places. I can show traffic near a place, for example “traffic near Hazratganj”.", "मेरे पास पार्किंग की जानकारी नहीं है। किसी जगह का ट्रैफ़िक बता सकता हूँ, जैसे “हज़रतगंज में ट्रैफ़िक”।"),
    (r"\b(metro|train|bus)\b.*\b(tim(e|es|ings?)|start|starts|open|opens|close|closes|last|first|schedule|when)\b|\b(last|first|when)\b.*\b(metro|train|bus)\b", "I don’t have first and last train or bus times. Please check upmetrorail.com for Lucknow or delhimetrorail.com for Delhi. I can plan the trip itself: “metro from Charbagh to Hazratganj”.", "मेरे पास पहली और आख़िरी मेट्रो या बस का समय नहीं है। लखनऊ के लिए upmetrorail.com और दिल्ली के लिए delhimetrorail.com देखें। यात्रा बता सकता हूँ: “चारबाग से हज़रतगंज मेट्रो”।"),
    (r"\bsafe\b.*\b(night|wom[ae]n|girls?|alone)\b(?!.*\b(air|asthma|pollut\w*)\b)", "I can only judge the air and the traffic, not how safe an area is. If you feel unsafe, call **112**.", "मैं सिर्फ़ हवा और ट्रैफ़िक के बारे में बता सकता हूँ, इलाक़ा कितना सुरक्षित है यह नहीं। असुरक्षित लगे तो **112** पर फ़ोन करें।"),
    (r"\b(my|a|the) report\b(?!.*\bINC-)", "Tell me its number, for example “status of INC-2027-ABC123”. You got it when you sent the report. I can’t delete a report from here.", "शिकायत का नंबर बताएँ, जैसे “INC-2027-ABC123”। यह शिकायत भेजते समय मिला था। मैं यहाँ से शिकायत हटा नहीं सकता।"),
    (r"\b(how much|what).*\bco\s?2\b.*\b(car|bike|scooter|auto|bus)\b", "A small petrol car makes about 149 g of CO₂ per km in the city, a two-wheeler about 57 g and a CNG auto about 79 g. Slow traffic makes it more. The Route planner shows it for each route.", "शहर में छोटी पेट्रोल कार हर किमी पर लगभग 149 ग्राम CO₂ छोड़ती है, दोपहिया लगभग 57 और CNG ऑटो लगभग 79 ग्राम। धीमे ट्रैफ़िक में यह बढ़ जाती है।"),
    (r"\b(which|what) (area|part|locality|road|place)s?\b.*\b(worst|cleanest|best|most polluted|dirtiest)\b.*\b(air|aqi|pollut\w*)\b|\bmost polluted (area|part|road)\b", "I can’t compare areas inside one city. The air model covers several kilometres at a time, so nearby areas look the same. I can compare cities: “compare air in Lucknow and Kanpur”.", "मैं एक ही शहर के इलाक़ों की तुलना नहीं कर सकता। हवा का मॉडल कई किलोमीटर एक साथ देखता है। शहरों की तुलना कर सकता हूँ: “लखनऊ और कानपुर की हवा”।"),
)


def everyday_answer(text: str, lang: str) -> str | None:
    meant = re.search(r"\baqi\s*(?:of\s*)?(\d{1,3})\b.*\b(mean|good|bad|ok|okay|safe)\b|\b(?:mean\w*|is)\b.*\baqi\s*(?:of\s*)?(\d{1,3})\b", text, re.IGNORECASE)
    if meant:
        from app.services.agents.citizen_words import ADVICE_HI, WORDS
        from app.services.cpcb_aqi import ADVICE
        value = int(meant.group(1) or meant.group(3))
        band = category_index(value)
        return (f"AQI {value} is **{CATEGORIES[band]}** on India’s scale. {ADVICE[band]}" if lang == "en" else f"भारतीय पैमाने पर AQI {value} **{WORDS['hi'][CATEGORIES[band]]}** है। {ADVICE_HI[band]}")
    return next(((english if lang == "en" else hindi) for pattern, english, hindi in CITIZEN if has(pattern, text)), None)


PLACES_NEAR = (("hospital", r"hospitals?|clinics?|doctors?", "health", {"hospital", "clinic"}), ("pharmacy", r"pharmac(y|ies)|chemists?|medical (store|shop)|medicines?", "health", {"pharmacy"}), ("petrol pump", r"petrol( pumps?)?|fuel|cng|diesel", "essentials", {"fuel"}),
               ("ATM", r"atms?|banks?|cash", "essentials", {"atm", "bank"}), ("police station", r"police", "essentials", {"police"}), ("toilet", r"toilets?|washrooms?|restrooms?", "essentials", {"toilets"}), ("place to eat", r"restaurants?|caf[eé]s?|food|dhabas?", "food", {"restaurant", "cafe", "fast food"}))
PLACE_HINDI = {"hospital": "अस्पताल", "pharmacy": "दवा की दुकान", "petrol pump": "पेट्रोल पंप", "ATM": "ATM", "police station": "पुलिस थाना", "toilet": "शौचालय", "place to eat": "खाने की जगह"}


def nearest_wanted(text: str) -> tuple | None:
    if not has(r"\b(nearest|nearby|closest|near me|find|where is|any)\b", text):
        return None
    return next((item for item in PLACES_NEAR if has(rf"\b({item[1]})\b", text)), None)
