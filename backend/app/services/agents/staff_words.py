"""How the staff assistant reads Hindi and situations such as rain or school closing, and its Hindi answers."""
from __future__ import annotations

import re

has = lambda pattern, text: bool(re.search(pattern, text, re.IGNORECASE))

PLAN_HINDI = {
    "Adaptive peak": "व्यस्त समय के अनुसार", "Bus priority": "बस को प्राथमिकता", "Off-peak": "ख़ाली समय", "Balanced": "संतुलित", "Morning rush": "सुबह की भीड़", "Evening rush": "शाम की भीड़", "School zone": "स्कूल क्षेत्र",
    "Freight priority": "माल गाड़ियों को प्राथमिकता", "Event exit": "कार्यक्रम के बाद", "Market area": "बाज़ार क्षेत्र", "Rainy weather": "बारिश", "Late night": "देर रात",
}
TRAFFIC_HINDI = {"Heavy north–south flow": "जब उत्तर–दक्षिण सड़क पर भीड़ हो", "Heavy east–west flow": "जब पूर्व–पश्चिम सड़क पर भीड़ हो", "Busy in both directions": "जब दोनों सड़कें व्यस्त हों", "Moderate traffic": "मध्यम यातायात में", "Light night traffic": "रात के हल्के यातायात में"}

# A situation in the question, and the plan made for it.
SITUATIONS = (
    (r"\b(rain\w*|wet|monsoon|fog)\b", "Rainy weather"), (r"\b(school|students|children)\b", "School zone"), (r"\b(match|concert|stadium|rally|event|festival|function)\b", "Event exit"),
    (r"\b(market|bazaa?r|shopping)\b", "Market area"), (r"\b(trucks?|freight|goods|lorr(y|ies))\b", "Freight priority"), (r"\b(buses|bus)\b", "Bus priority"), (r"\b(late night|night|midnight)\b", "Late night"),
)

# Hindi and Hinglish -> the English the rules read.
_MEANINGS = (
    ("citizen reports waiting", r"शिकायत|\bshikayat\w*"), ("which plan should I avoid", r"(योजना|प्लान|\bplan).*((?<!\S)(न|नहीं|मत)(?!\S)|खराब|बेकार|\bna\b|\bnahi\b|\bmat\b|kharab)|(खराब|kharab).*(योजना|प्लान|plan)"),
    ("which plan works best", r"(सबसे अच्छ|बेहतर|कौन.?सी|कौन.?सा|\bbest\b|\bkaun\b|\bsabse acch?\w*).*(योजना|प्लान|\bplan)|(योजना|प्लान|\bplan).*(सबसे अच्छ|बेहतर|कौन|चल|\bbest\b|\bkaun\b)"),
    ("heavy north-south", r"उत्तर.?दक्षिण"), ("heavy east-west", r"पूर्व.?पश्चिम"), ("rain", r"बारिश|\bbaa?rish\b"), ("school", r"स्कूल"), ("night", r"रात\b|\braat\b"), ("market", r"बाजार|\bbazaar\b"), ("buses", r"बस(ों)?\b"),
    ("traffic now", r"ट्रैफिक|यातायात|जाम|\bjam\b"), ("air now", r"हवा|प्रदूषण|एक्यूआई|\bhawa\b|\bpradushan\b"), ("sensor status", r"सेंसर|\bsensor\b"), ("queue forecast", r"अनुमान|भविष्य"), ("why worse", r"क्यों|\bkyu?n?\b"),
)


def staff_english(question: str) -> str:
    from app.services.agents.citizen_words import PLACES, fold, is_devanagari
    if not is_devanagari(question) and not has(r"\b(hai|hain|kya|kaun|kaisa|kaisi|kitn\w+|sabse|batao|mein)\b", question):
        return question
    text = fold(question)
    found = [english for english, pattern in _MEANINGS if re.search(pattern.replace(r"\b", r"(?:(?<![\w\u0900-\u0963])|(?![\w\u0900-\u0963]))"), text)]
    if any(item.startswith("which plan") for item in found):
        found = [item for item in found if item not in ("traffic now", "air now")]
    if "which plan should I avoid" in found:
        found = [item for item in found if item != "which plan works best"]
    plans = [name for name, hindi in PLAN_HINDI.items() if fold(hindi) in text and name not in ("Rainy weather", "Late night")]
    cities = [f"in {PLACES[city]}" for city in ("लखनऊ", "दिल्ली", "कानपुर", "गोवा", "मुंबई") if city in text]
    return " ".join([*found, *plans, *cities[:1]]) or question


# (what the question looks like, English, Hindi). First match wins.
GENERAL = (
    (r"^\W*(thanks?|thank you|ok thanks|shukriya|dhanyavad|धन्यवाद|शुक्रिया)\b", "You’re welcome.", "आपका स्वागत है।"),
    (r"\b(what is|explain|meaning of)\b.*\bfixed\b|\bfixed (timing|time|signal)s?\b.*\b(mean|what)\b", "**Fixed timing** is the usual signal: a 90-second cycle with 42 seconds of green for each road, whatever the traffic is like. Every plan is compared with it.", "**तय समय** वाला सिग्नल हर बार एक जैसा चलता है: 90 सेकंड का चक्र, हर सड़क को 42 सेकंड हरी बत्ती। हर योजना की तुलना इसी से होती है।"),
    (r"\bhow many\b.*\bplans?\b", "There are **12** signal plans. Six made waiting clearly longer than fixed timing in our test, so choose one that matches the traffic. Ask “which plan should I avoid?” to see them.", "कुल **12** सिग्नल योजनाएँ हैं। हमारी जाँच में छह ने तय समय से ज़्यादा इंतज़ार कराया, इसलिए यातायात देखकर चुनें।"),
    (r"\b(how (was|were|is|are|did).*\b(test\w*|measur\w*|simulat\w*)|is (this|it|the data) (real|live|true|accurate)|real data|why (should|can) i trust|can i trust|how reliable)\b", "The signal results are **simulated**, not from a real junction. We ran each plan in Eclipse SUMO on a sample grid of 16 junctions, five times with different random traffic, against fixed timing on the same vehicles. Road speeds (TomTom) and air quality (Copernicus model) are live.", "सिग्नल के नतीजे **सिमुलेशन** के हैं, असली चौराहे के नहीं। हर योजना SUMO में 16 चौराहों की नमूना सड़कों पर पाँच बार चलाई गई, उन्हीं गाड़ियों पर तय समय से तुलना करके। सड़कों की रफ़्तार (TomTom) और हवा (Copernicus मॉडल) लाइव हैं।"),
    (r"\b(can|could|will|please) (you|it|this)?\s*(change|control|switch|turn|operate|set)\b.*\b(signals?|lights?)\b|^\W*(change|control|switch|turn) (the )?(signals?|lights?)\b", "No. This app never controls real signals. It tests plans in a simulator, and a person decides what to do with the result.", "नहीं। यह ऐप असली सिग्नल नहीं चलाता। यह सिमुलेशन में योजनाएँ जाँचता है, और फ़ैसला इंसान करता है।"),
    (r"\b(approve|reject)\b", "I can’t approve or reject from the chat. Sign in, open **Traffic Agent**, run it on a vehicle count, and use the Approve or Reject button under the draft.", "मैं चैट से मंज़ूर या नामंज़ूर नहीं कर सकता। साइन इन करके **ट्रैफ़िक एजेंट** खोलें और योजना के नीचे दिए बटन इस्तेमाल करें।"),
    (r"\b(close|resolve|dismiss|delete)\b.*\b(report|INC-)", "I can’t close reports from the chat. Sign in and open **Alerts and reports**: each report has Confirm, Mark as fixed and Dismiss.", "मैं चैट से शिकायत बंद नहीं कर सकता। साइन इन करके **चेतावनियाँ और शिकायतें** खोलें।"),
    (r"\bhow (do|can|to)\b.*\b(count|detect)\b.*\b(vehicles?|cars?|traffic)\b", "Open **Traffic Lab**, choose a photo or video of the road, mark the two roads, and press Count vehicles. The count then goes to Traffic Agent by itself.", "**ट्रैफ़िक लैब** खोलें, सड़क की फ़ोटो या वीडियो चुनें, दोनों सड़कें तय करें और गिनती शुरू करें। गिनती अपने आप ट्रैफ़िक एजेंट में पहुँच जाती है।"),
    (r"\bwhat (is|does)\b.*\btraffic agent\b", "**Traffic Agent** takes a vehicle count from Traffic Lab, tries five signal cycle lengths in the simulator and drafts the one with the shortest wait. A person approves or rejects it.", "**ट्रैफ़िक एजेंट** ट्रैफ़िक लैब की गिनती लेकर सिमुलेशन में पाँच तरह के चक्र आज़माता है और सबसे कम इंतज़ार वाली योजना बनाता है। मंज़ूरी इंसान देता है।"),
    (r"\b(co\s?2|emissions?|fuel)\b.*\b(saved?|reduced|cut)\b.*\b(we|so far|today|this (week|month))\b|\bhow much\b.*\bco\s?2\b.*\bsave\b", "Nothing has been saved on real roads yet, because no plan is running on real signals. In simulation the best plan cut CO₂ by 7%.", "असली सड़कों पर अभी कोई बचत नहीं हुई, क्योंकि कोई योजना असली सिग्नल पर नहीं चल रही। सिमुलेशन में सबसे अच्छी योजना ने CO₂ 7% घटाया।"),
    (r"\b(ambulance|fire engine|emergency vehicle)\b", "I can’t clear the signals for it. Call the traffic control room, or **112** in an emergency. The Route planner has an Ambulance option that shows the fastest road route.", "मैं सिग्नल ख़ाली नहीं करा सकता। यातायात नियंत्रण कक्ष या आपात स्थिति में **112** पर फ़ोन करें। “रास्ता खोजें” में एम्बुलेंस का विकल्प सबसे तेज़ रास्ता दिखाता है।"),
    (r"\b(which|what) junctions?\b.*\b(worst|busiest|jam\w*|heavy|congested)\b", "No junction sends us live counts, so I can’t rank them. I can show live road speeds: “traffic now in Lucknow”.", "कोई चौराहा हमें लाइव गिनती नहीं भेजता, इसलिए क्रम नहीं बता सकता। सड़कों की लाइव रफ़्तार बता सकता हूँ: “लखनऊ में ट्रैफ़िक”।"),
    (r"\b(will|going to)\b.*\b(jam|traffic|congest\w*)\b|\b(jam|traffic)\b.*\b(tomorrow|in \d+ min\w*|later|next hour)\b", "I have no forecast for real roads. Our jam forecast works on simulated traffic only. Ask “traffic now” for live speeds.", "असली सड़कों का अनुमान मेरे पास नहीं है। जाम का अनुमान सिर्फ़ सिमुलेशन पर चलता है। अभी की रफ़्तार के लिए “अभी ट्रैफ़िक” पूछें।"),
    (r"\b(what should i do|what to do|advice|action)\b.*\b(pollut\w*|air|aqi)\b|\b(pollut\w*|air|aqi)\b.*\bwhat (should|to|can)\b.*\bdo\b", "On a bad-air day: stop open burning, sprinkle main roads, and keep heavy vehicles off the busiest roads at peak hours. The **Air Quality** page shows the advice for today’s level.", "ख़राब हवा वाले दिन: खुले में जलाना रोकें, मुख्य सड़कों पर पानी छिड़कें, और भीड़ के समय भारी गाड़ियाँ व्यस्त सड़कों से दूर रखें। आज की सलाह **वायु गुणवत्ता** पेज पर है।"),
    (r"\b(which|what) (area|part|place)s?\b.*\b(pollut\w*|worst air|dirtiest)\b", "I can’t compare areas inside one city: the air model covers several kilometres at a time. The **Pollution Heatmap** shows streets our own sensor has driven.", "मैं एक ही शहर के इलाक़ों की तुलना नहीं कर सकता: हवा का मॉडल कई किलोमीटर एक साथ देखता है। **प्रदूषण हीटमैप** में वे सड़कें हैं जहाँ हमारा सेंसर गया।"),
)


def general_answer(text: str, lang: str) -> str | None:
    return next(((english if lang == "en" else hindi) for pattern, english, hindi in GENERAL if has(pattern, text)), None)
