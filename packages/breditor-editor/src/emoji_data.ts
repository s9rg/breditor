/**
 * Built-in English emoji dataset, `@breditor/editor/emoji-data` (docs/EMOJI.md). A separate opt-in entry:
 * nothing else in the SDK imports this module, so hosts that do not import it ship none of its bytes.
 *
 * Data: a hand-picked subset of 1,228 commonly used, fully qualified RGI emoji introduced in Emoji 12.1
 * or earlier (for broad font coverage), grouped by the Unicode emoji groups. Names are the
 * English CLDR short names of the Unicode emoji data files for Emoji 15.1 (`emoji-test.txt`, © Unicode, Inc.,
 * Unicode License v3, https://www.unicode.org/license.txt); a test checks every sequence, name and Emoji
 * version against a vendored copy of that file (tests/fixtures/unicode/emoji-test-15.1.txt).
 * The selection, the extra shortcodes and the search keywords are original to Breditor (MIT OR Apache-2.0).
 * `tone` marks sequences that accept one Fitzpatrick skin-tone modifier after their first code point.
 *
 * Encoding: one line per emoji, `emoji|name|extra shortcodes|keywords|t`, with space-separated lists and the
 * last fields optional. Every `name` also yields a shortcode (`thumbs up` → `:thumbs_up:`).
 */
import type {RichEmojiDataset,RichEmojiCategoryInput,RichEmojiInput} from "@breditor/experimental-rich-content";

/** Version of this dataset's content; bumped whenever entries, names, codes or keywords change. */
export const emojiDataVersion="2";
const groups:readonly (readonly [string,string,string])[]=[
["smileys-emotion","Smileys & emotion",`😀|grinning face|grinning|happy smile
😃|grinning face with big eyes|smiley|happy
😄|grinning face with smiling eyes|smile|happy laugh
😁|beaming face with smiling eyes|grin|happy
😆|grinning squinting face|laughing satisfied|laugh
😅|grinning face with sweat|sweat_smile|relief
🤣|rolling on the floor laughing|rofl|lol laugh
😂|face with tears of joy|joy|lol laugh
🙂|slightly smiling face|slight_smile|smile
🙃|upside-down face|upside_down|silly
😉|winking face|wink|
😊|smiling face with smiling eyes|blush|happy
😇|smiling face with halo|innocent|angel
🥰|smiling face with hearts||love adore
😍|smiling face with heart-eyes|heart_eyes|love crush
🤩|star-struck||wow amazing
😘|face blowing a kiss|kissing_heart|love
😗|kissing face|kissing|
☺️|smiling face|relaxed|
😚|kissing face with closed eyes|kissing_closed_eyes|
😙|kissing face with smiling eyes|kissing_smiling_eyes|
😋|face savoring food|yum|delicious tasty
😛|face with tongue|stuck_out_tongue|
😜|winking face with tongue|stuck_out_tongue_winking_eye|silly
🤪|zany face|crazy|silly
😝|squinting face with tongue|stuck_out_tongue_closed_eyes|
🤑|money-mouth face|money_mouth|rich
🤗|smiling face with open hands|hugging_face hugs|hug
🤭|face with hand over mouth||oops giggle
🤫|shushing face|shush|quiet secret
🤔|thinking face|thinking|think hmm
🤐|zipper-mouth face|zipper_mouth|secret
🤨|face with raised eyebrow|raised_eyebrow|skeptical
😐|neutral face|neutral|meh
😑|expressionless face|expressionless|
😶|face without mouth|no_mouth|
😏|smirking face|smirk|
😒|unamused face|unamused|meh
🙄|face with rolling eyes|roll_eyes|
😬|grimacing face|grimacing|awkward
🤥|lying face|liar|
😌|relieved face|relieved|
😔|pensive face|pensive|sad
😪|sleepy face|sleepy|tired
🤤|drooling face|drool|
😴|sleeping face|sleeping|zzz tired
😷|face with medical mask|mask|sick
🤒|face with thermometer||sick ill
🤕|face with head-bandage||hurt
🤢|nauseated face|nauseated|sick
🤮|face vomiting|vomit|sick
🤧|sneezing face|sneeze|sick
🥵|hot face||heat sweat
🥶|cold face||freezing
🥴|woozy face||dizzy
😵|face with crossed-out eyes|dizzy_face|
🤯|exploding head|mind_blown|shocked
🤠|cowboy hat face|cowboy|
🥳|partying face|party|celebrate birthday
😎|smiling face with sunglasses|sunglasses|cool
🤓|nerd face|nerd|geek
🧐|face with monocle|monocle|
😕|confused face|confused|
😟|worried face|worried|
🙁|slightly frowning face|slight_frown|sad
☹️|frowning face||sad
😮|face with open mouth|open_mouth|wow surprised
😯|hushed face|hushed|surprised
😲|astonished face|astonished|shocked
😳|flushed face|flushed|embarrassed
🥺|pleading face|pleading|please
😦|frowning face with open mouth|frowning|
😧|anguished face|anguished|
😨|fearful face|fearful|scared
😰|anxious face with sweat|cold_sweat|nervous
😥|sad but relieved face|disappointed_relieved|
😢|crying face|cry|sad tear
😭|loudly crying face|sob|sad
😱|face screaming in fear|scream|scared
😖|confounded face|confounded|
😣|persevering face|persevere|
😞|disappointed face|disappointed|sad
😓|downcast face with sweat|sweat|
😩|weary face|weary|tired
😫|tired face|tired_face|
🥱|yawning face|yawn|tired bored
😤|face with steam from nose|triumph|
😡|enraged face|rage|angry mad
😠|angry face|angry|mad
🤬|face with symbols on mouth|cursing|swearing
😈|smiling face with horns|smiling_imp|devil
👿|angry face with horns|imp|devil
💀|skull||dead
☠️|skull and crossbones||danger poison
💩|pile of poo|poop|
🤡|clown face|clown|
👹|ogre||monster
👺|goblin||monster
👻|ghost||halloween
👽|alien||ufo
👾|alien monster|space_invader|game
🤖|robot||bot
😺|grinning cat|smiley_cat|
😸|grinning cat with smiling eyes|smile_cat|
😹|cat with tears of joy|joy_cat|
😻|smiling cat with heart-eyes|heart_eyes_cat|
😼|cat with wry smile|smirk_cat|
😽|kissing cat||
🙀|weary cat|scream_cat|
😿|crying cat|crying_cat_face|
😾|pouting cat||
🙈|see-no-evil monkey|see_no_evil|
🙉|hear-no-evil monkey|hear_no_evil|
🙊|speak-no-evil monkey|speak_no_evil|
💋|kiss mark|kiss|lips
💌|love letter||
💘|heart with arrow|cupid|love
💝|heart with ribbon|gift_heart|
💖|sparkling heart||love
💗|growing heart|heartpulse|
💓|beating heart|heartbeat|
💞|revolving hearts||love
💕|two hearts||love
💟|heart decoration||
❣️|heart exclamation||
💔|broken heart||sad
❤️|red heart|heart|love
🧡|orange heart||
💛|yellow heart||
💚|green heart||
💙|blue heart||
💜|purple heart||
🤎|brown heart||
🖤|black heart||
🤍|white heart||
💯|hundred points|100|perfect score
💢|anger symbol|anger|
💥|collision|boom|explosion
💫|dizzy||star
💦|sweat droplets|sweat_drops|water
💨|dashing away|dash|fast wind
💬|speech balloon|speech|comment chat
🗨️|left speech bubble||
💭|thought balloon|thought|think
💤|ZZZ||sleep`],
["people-body","People & body",`👋|waving hand|wave|hello hi bye|t
🤚|raised back of hand|raised_back_of_hand||t
🖐️|hand with fingers splayed|raised_hand_with_fingers_splayed||t
✋|raised hand|hand high_five|stop|t
🖖|vulcan salute|vulcan|spock|t
👌|OK hand||perfect|t
🤏|pinching hand||small|t
✌️|victory hand|v|peace|t
🤞|crossed fingers||luck hope|t
🤟|love-you gesture|love_you||t
🤘|sign of the horns|metal|rock|t
🤙|call me hand|call_me||t
👈|backhand index pointing left|point_left||t
👉|backhand index pointing right|point_right||t
👆|backhand index pointing up|point_up_2||t
🖕|middle finger|||t
👇|backhand index pointing down|point_down||t
☝️|index pointing up|point_up||t
👍|thumbs up|+1 thumbsup|like yes approve|t
👎|thumbs down|thumbsdown|dislike no|t
✊|raised fist|fist||t
👊|oncoming fist|punch fist_bump||t
🤛|left-facing fist|fist_left||t
🤜|right-facing fist|fist_right||t
👏|clapping hands|clap|applause bravo|t
🙌|raising hands|raised_hands|hooray celebrate|t
👐|open hands|||t
🤲|palms up together|||t
🤝|handshake||deal agreement
🙏|folded hands|pray|please thanks hope|t
✍️|writing hand|||t
💅|nail polish|nail_care||t
🤳|selfie|||t
💪|flexed biceps|muscle|strong|t
🦾|mechanical arm||prosthesis
🦵|leg|||t
🦶|foot|||t
👂|ear||hear|t
👃|nose||smell|t
🧠|brain||smart
🦷|tooth||
🦴|bone||
👀|eyes||look see
👁️|eye||
👅|tongue||
👄|mouth|lips|
👶|baby|||t
🧒|child|||t
👦|boy|||t
👧|girl|||t
🧑|person|||t
👱|person: blond hair|blond||t
👨|man|||t
🧔|person: beard|bearded_person||t
👩|woman|||t
🧓|older person|||t
👴|old man|older_man||t
👵|old woman|older_woman||t
🙍|person frowning|||t
🙎|person pouting|||t
🙅|person gesturing NO|no_good||t
🙆|person gesturing OK|||t
💁|person tipping hand|||t
🙋|person raising hand|raising_hand||t
🧏|deaf person|||t
🙇|person bowing|bow||t
🤦|person facepalming|facepalm||t
🤷|person shrugging|shrug|idk|t
🧑‍⚕️|health worker||doctor nurse|t
🧑‍🎓|student||graduate|t
🧑‍🏫|teacher||professor|t
🧑‍🍳|cook||chef|t
🧑‍🔧|mechanic|||t
🧑‍🏭|factory worker|||t
🧑‍💼|office worker||business|t
🧑‍🔬|scientist|||t
🧑‍💻|technologist||developer coder programmer|t
🧑‍🎨|artist||painter|t
🧑‍🚀|astronaut||space|t
👩‍💻|woman technologist||developer coder|t
👨‍💻|man technologist||developer coder|t
👩‍🔬|woman scientist|||t
👨‍🍳|man cook||chef|t
👩‍🏫|woman teacher|||t
👮|police officer|cop|police|t
🕵️|detective||spy|t
💂|guard|||t
👷|construction worker|||t
🤴|prince|||t
👸|princess|||t
👳|person wearing turban|||t
🧕|woman with headscarf|||t
🤵|person in tuxedo|||t
👰|person with veil||wedding|t
🤰|pregnant woman|||t
🤱|breast-feeding|||t
👼|baby angel|||t
🎅|Santa Claus|santa|christmas|t
🤶|Mrs. Claus|mrs_claus|christmas|t
🦸|superhero||hero|t
🦹|supervillain||villain|t
🧙|mage||wizard magic|t
🧚|fairy|||t
🧛|vampire|||t
🧜|merperson||mermaid|t
🧝|elf|||t
🧞|genie||
🧟|zombie||
💆|person getting massage|massage||t
💇|person getting haircut|haircut||t
🚶|person walking|walking|walk|t
🧍|person standing|||t
🧎|person kneeling|||t
🏃|person running|running runner|run|t
💃|woman dancing|dancer|dance|t
🕺|man dancing||dance|t
👯|people with bunny ears|dancers|
🧖|person in steamy room||sauna|t
🧗|person climbing||climb|t
🏇|horse racing|||t
⛷️|skier||ski
🏂|snowboarder|||t
🏌️|person golfing||golf|t
🏄|person surfing||surf|t
🚣|person rowing boat|||t
🏊|person swimming||swim|t
⛹️|person bouncing ball|||t
🏋️|person lifting weights||gym|t
🚴|person biking||cycling bike|t
🤸|person cartwheeling|||t
🤼|people wrestling||
🤽|person playing water polo|||t
🤾|person playing handball|||t
🤹|person juggling|||t
🧘|person in lotus position||yoga meditation|t
🛀|person taking bath|bath||t
🛌|person in bed|sleeping_bed||t
👭|women holding hands||
👫|woman and man holding hands|couple|
👬|men holding hands||
💏|kiss|couplekiss|love
💑|couple with heart||love
👪|family||
🗣️|speaking head||speak
👤|bust in silhouette|bust_in_silhouette|user
👥|busts in silhouette|busts_in_silhouette|users group
👣|footprints||`],
["animals-nature","Animals & nature",`🐵|monkey face||
🐒|monkey||
🦍|gorilla||
🐶|dog face|dog|puppy pet
🐕|dog||
🦮|guide dog||
🐩|poodle||
🐺|wolf||
🦊|fox|fox_face|
🦝|raccoon||
🐱|cat face|cat|kitten pet
🐈|cat||
🦁|lion||
🐯|tiger face|tiger|
🐅|tiger||
🐆|leopard||
🐴|horse face|horse|
🐎|horse||
🦄|unicorn||
🦓|zebra||
🦌|deer||
🐮|cow face|cow|
🐂|ox||
🐷|pig face|pig|
🐖|pig||
🐗|boar||
🐑|ewe|sheep|
🐐|goat||
🐪|camel||
🦙|llama||
🦒|giraffe||
🐘|elephant||
🦏|rhinoceros||
🐭|mouse face|mouse|
🐁|mouse||
🐹|hamster||
🐰|rabbit face|rabbit|bunny
🐇|rabbit||
🐿️|chipmunk|squirrel|
🦔|hedgehog||
🦇|bat||
🐻|bear||
🐨|koala||
🐼|panda|panda_face|
🦥|sloth||lazy
🦘|kangaroo||
🦡|badger||
🐾|paw prints|feet|
🦃|turkey||
🐔|chicken||
🐓|rooster||
🐣|hatching chick||
🐤|baby chick||
🐦|bird||
🐧|penguin||
🕊️|dove||peace
🦅|eagle||
🦆|duck||
🦢|swan||
🦉|owl||
🦩|flamingo||
🦚|peacock||
🦜|parrot||
🐸|frog||
🐊|crocodile||
🐢|turtle||
🦎|lizard||
🐍|snake||
🐲|dragon face||
🐉|dragon||
🦕|sauropod||dinosaur
🦖|T-Rex|t_rex|dinosaur
🐳|spouting whale|whale|
🐋|whale||
🐬|dolphin||
🐟|fish||
🐠|tropical fish||
🐡|blowfish||
🦈|shark||
🐙|octopus||
🐚|spiral shell|shell|
🐌|snail||slow
🦋|butterfly||
🐛|bug||
🐜|ant||
🐝|honeybee|bee|
🐞|lady beetle|ladybug|
🦗|cricket||
🕷️|spider||
🕸️|spider web||
🦂|scorpion||
🦟|mosquito||
🦠|microbe||virus germ
💐|bouquet||flowers
🌸|cherry blossom||flower spring
💮|white flower||
🏵️|rosette||
🌹|rose||flower love
🥀|wilted flower||
🌺|hibiscus||flower
🌻|sunflower||flower
🌼|blossom||flower
🌷|tulip||flower
🌱|seedling||plant grow
🌲|evergreen tree||tree
🌳|deciduous tree||tree
🌴|palm tree||tree beach
🌵|cactus||desert
🌾|sheaf of rice||
🌿|herb||plant
☘️|shamrock||
🍀|four leaf clover||luck
🍁|maple leaf||autumn fall
🍂|fallen leaf||autumn fall
🍃|leaf fluttering in wind||
🍄|mushroom||`],
["food-drink","Food & drink",`🍇|grapes||fruit
🍈|melon||fruit
🍉|watermelon||fruit
🍊|tangerine|orange|fruit
🍋|lemon||fruit
🍌|banana||fruit
🍍|pineapple||fruit
🥭|mango||fruit
🍎|red apple|apple|fruit
🍏|green apple||fruit
🍐|pear||fruit
🍑|peach||fruit
🍒|cherries||fruit
🍓|strawberry||fruit
🥝|kiwi fruit|kiwi|fruit
🍅|tomato||
🥥|coconut||
🥑|avocado||
🍆|eggplant|aubergine|
🥔|potato||
🥕|carrot||
🌽|ear of corn|corn|
🌶️|hot pepper|chili|spicy
🥒|cucumber||
🥬|leafy green||
🥦|broccoli||
🧄|garlic||
🧅|onion||
🥜|peanuts||nuts
🌰|chestnut||
🍞|bread||
🥐|croissant||
🥖|baguette bread|baguette|
🥨|pretzel||
🥯|bagel||
🥞|pancakes||breakfast
🧇|waffle||breakfast
🧀|cheese wedge|cheese|
🍖|meat on bone||
🍗|poultry leg||chicken
🥩|cut of meat||steak
🥓|bacon||breakfast
🍔|hamburger|burger|
🍟|french fries|fries|
🍕|pizza||
🌭|hot dog||
🥪|sandwich||
🌮|taco||
🌯|burrito||
🥙|stuffed flatbread||
🧆|falafel||
🥚|egg||breakfast
🍳|cooking|fried_egg|breakfast
🥘|shallow pan of food|paella|
🍲|pot of food|stew|
🥣|bowl with spoon|cereal|
🥗|green salad|salad|
🍿|popcorn||movie
🧈|butter||
🧂|salt||
🥫|canned food||
🍱|bento box|bento|
🍘|rice cracker||
🍙|rice ball||
🍚|cooked rice|rice|
🍛|curry rice|curry|
🍜|steaming bowl|ramen noodles|
🍝|spaghetti|pasta|
🍠|roasted sweet potato||
🍢|oden||
🍣|sushi||
🍤|fried shrimp||
🍥|fish cake with swirl||
🥮|moon cake||
🍡|dango||
🥟|dumpling||
🥠|fortune cookie||
🥡|takeout box||
🦀|crab||
🦞|lobster||
🦐|shrimp||
🦑|squid||
🦪|oyster||
🍦|soft ice cream|icecream|dessert
🍧|shaved ice||dessert
🍨|ice cream||dessert
🍩|doughnut|donut|dessert
🍪|cookie||dessert
🎂|birthday cake|birthday|party
🍰|shortcake|cake|dessert
🧁|cupcake||dessert
🥧|pie||dessert
🍫|chocolate bar|chocolate|
🍬|candy||sweet
🍭|lollipop||sweet
🍮|custard|pudding|dessert
🍯|honey pot|honey|
🍼|baby bottle||milk
🥛|glass of milk|milk|
☕|hot beverage|coffee|tea drink
🍵|teacup without handle|tea|drink
🍶|sake||drink
🍾|bottle with popping cork|champagne|celebrate
🍷|wine glass|wine|drink
🍸|cocktail glass|cocktail|drink
🍹|tropical drink||drink
🍺|beer mug|beer|drink
🍻|clinking beer mugs|beers|cheers
🥂|clinking glasses|champagne_glasses|cheers toast
🥃|tumbler glass|whisky|drink
🥤|cup with straw||drink soda
🧃|beverage box|juice_box|drink
🧉|mate||drink
🧊|ice||cold
🥢|chopsticks||
🍽️|fork and knife with plate||dinner
🍴|fork and knife|cutlery|
🥄|spoon||`],
["travel-places","Travel & places",`🌍|globe showing Europe-Africa|earth_africa|world earth globe
🌎|globe showing Americas|earth_americas|world earth globe
🌏|globe showing Asia-Australia|earth_asia|world earth globe
🌐|globe with meridians||internet web
🗺️|world map||map
🧭|compass||navigation
🏔️|snow-capped mountain||
⛰️|mountain||
🌋|volcano||
🗻|mount fuji||
🏕️|camping||
🏖️|beach with umbrella|beach|vacation
🏜️|desert||
🏝️|desert island|island|vacation
🏞️|national park||
🏟️|stadium||
🏛️|classical building||
🏗️|building construction||
🏘️|houses||
🏠|house|home|
🏡|house with garden||home
🏢|office building|office|work
🏣|Japanese post office||
🏥|hospital||
🏦|bank||money
🏨|hotel||
🏪|convenience store||shop
🏫|school||
🏬|department store||shop
🏭|factory||
🏯|Japanese castle||
🏰|castle||
💒|wedding||
🗼|Tokyo tower||
🗽|Statue of Liberty||
⛪|church||
🕌|mosque||
🛕|hindu temple||
🕍|synagogue||
⛩️|shinto shrine||
🕋|kaaba||
⛲|fountain||
⛺|tent||camping
🌁|foggy||
🌃|night with stars||
🏙️|cityscape||city
🌄|sunrise over mountains||
🌅|sunrise||
🌆|cityscape at dusk||
🌇|sunset||
🌉|bridge at night||
🎠|carousel horse||
🎡|ferris wheel||
🎢|roller coaster||
🚂|locomotive||train
🚃|railway car||train
🚄|high-speed train||train
🚆|train||
🚇|metro|subway|
🚉|station||train
🚊|tram||
🚝|monorail||
🚌|bus||
🚎|trolleybus||
🚐|minibus||
🚑|ambulance||
🚒|fire engine||
🚓|police car||
🚕|taxi||
🚗|automobile|car|
🚙|sport utility vehicle|suv|car
🚚|delivery truck|truck|
🚜|tractor||
🏎️|racing car||
🏍️|motorcycle||
🛵|motor scooter||
🚲|bicycle|bike|
🛴|kick scooter||
🚏|bus stop||
⛽|fuel pump|fuelpump|gas
🚨|police car light|rotating_light|alarm siren
🚥|horizontal traffic light||
🚦|vertical traffic light|traffic_light|
🛑|stop sign||
🚧|construction||
⚓|anchor||
⛵|sailboat||boat
🚤|speedboat||boat
🛳️|passenger ship||
⛴️|ferry||
🚢|ship||boat
✈️|airplane|plane|flight travel
🛫|airplane departure||flight
🛬|airplane arrival||flight
🪂|parachute||
💺|seat||
🚁|helicopter||
🚀|rocket|launch|space ship
🛸|flying saucer|ufo|
🧳|luggage||travel
⌛|hourglass done||time
⏳|hourglass not done||time wait
⌚|watch||time
⏰|alarm clock|alarm|time
⏱️|stopwatch||timer
⏲️|timer clock||
🕰️|mantelpiece clock||
🌑|new moon||
🌒|waxing crescent moon||
🌓|first quarter moon||
🌔|waxing gibbous moon||
🌕|full moon||
🌖|waning gibbous moon||
🌗|last quarter moon||
🌘|waning crescent moon||
🌙|crescent moon|moon|night
🌚|new moon face||
🌛|first quarter moon face||
🌡️|thermometer||temperature
☀️|sun|sunny|weather
🌝|full moon face||
🌞|sun with face||
⭐|star||
🌟|glowing star|star2|
🌠|shooting star||wish
🌌|milky way||space
☁️|cloud||weather
⛅|sun behind cloud|partly_sunny|weather
⛈️|cloud with lightning and rain||storm weather
🌤️|sun behind small cloud||weather
🌥️|sun behind large cloud||weather
🌦️|sun behind rain cloud||weather
🌧️|cloud with rain||weather
🌨️|cloud with snow||weather
🌩️|cloud with lightning||weather
🌪️|tornado||weather
🌫️|fog||weather
🌬️|wind face||weather
🌀|cyclone||
🌈|rainbow||
🌂|closed umbrella||
☂️|umbrella||rain
☔|umbrella with rain drops||rain
⛱️|umbrella on ground||beach
⚡|high voltage|zap lightning|
❄️|snowflake||winter cold
☃️|snowman||winter
⛄|snowman without snow||winter
☄️|comet||
🔥|fire|flame lit|hot
💧|droplet||water
🌊|water wave|ocean|wave sea`],
["activities","Activities",`🎃|jack-o-lantern||halloween
🎄|Christmas tree|christmas_tree|
🎆|fireworks||celebrate
🎇|sparkler||
🧨|firecracker||
✨|sparkles||shiny new
🎈|balloon||party
🎉|party popper|tada|party celebrate congratulations
🎊|confetti ball||party
🎋|tanabata tree||
🎍|pine decoration||
🎎|Japanese dolls||
🎏|carp streamer||
🎐|wind chime||
🎑|moon viewing ceremony||
🧧|red envelope||
🎀|ribbon||
🎁|wrapped gift|gift present|birthday
🎗️|reminder ribbon||
🎟️|admission tickets||
🎫|ticket||
🎖️|military medal||
🏆|trophy||win award
🏅|sports medal|medal|
🥇|1st place medal|first_place|gold
🥈|2nd place medal|second_place|silver
🥉|3rd place medal|third_place|bronze
⚽|soccer ball|soccer football|
⚾|baseball||
🥎|softball||
🏀|basketball||
🏐|volleyball||
🏈|american football||
🏉|rugby football|rugby|
🎾|tennis||
🥏|flying disc||frisbee
🎳|bowling||
🏏|cricket game||
🏑|field hockey||
🏒|ice hockey||
🥍|lacrosse||
🏓|ping pong||table_tennis
🏸|badminton||
🥊|boxing glove||
🥋|martial arts uniform||karate judo
🥅|goal net||
⛳|flag in hole|golf|
⛸️|ice skate||
🎣|fishing pole||fishing
🤿|diving mask||
🎽|running shirt||
🎿|skis||
🛷|sled||
🥌|curling stone||
🎯|bullseye|dart|target
🪀|yo-yo||
🪁|kite||
🎱|pool 8 ball|8ball|billiards
🔮|crystal ball||magic
🎮|video game|game|controller
🕹️|joystick||game
🎰|slot machine||
🎲|game die|dice|
🧩|puzzle piece|jigsaw|
🧸|teddy bear||toy
♠️|spade suit|spades|cards
♥️|heart suit|hearts|cards
♦️|diamond suit|diamonds|cards
♣️|club suit|clubs|cards
♟️|chess pawn||chess
🃏|joker||cards
🀄|mahjong red dragon|mahjong|
🎴|flower playing cards||
🎭|performing arts||theater
🖼️|framed picture||art
🎨|artist palette|art|paint
🧵|thread||
🧶|yarn||knit`],
["objects","Objects",`👓|glasses|eyeglasses|
🕶️|sunglasses|dark_sunglasses|
🥽|goggles||
🥼|lab coat||
🦺|safety vest||
👔|necktie||
👕|t-shirt|shirt tshirt|
👖|jeans||
🧣|scarf||
🧤|gloves||
🧥|coat||
🧦|socks||
👗|dress||
👘|kimono||
🥻|sari||
🩱|one-piece swimsuit||
👙|bikini||
👚|woman’s clothes||
👛|purse||
👜|handbag||
👝|clutch bag||
🛍️|shopping bags||shopping
🎒|backpack||school
👞|man’s shoe|shoe|
👟|running shoe|sneaker|
🥾|hiking boot||
🥿|flat shoe||
👠|high-heeled shoe|high_heel|
👡|woman’s sandal|sandal|
🩰|ballet shoes||
👢|woman’s boot|boot|
👑|crown||king queen
👒|woman’s hat||
🎩|top hat||
🎓|graduation cap||school
🧢|billed cap||
⛑️|rescue worker’s helmet||
📿|prayer beads||
💄|lipstick||makeup
💍|ring||wedding
💎|gem stone|gem|diamond
🔇|muted speaker|mute|
🔈|speaker low volume|speaker|
🔉|speaker medium volume||
🔊|speaker high volume|loud_sound|
📢|loudspeaker||announcement
📣|megaphone||
📯|postal horn||
🔔|bell||notification
🔕|bell with slash|no_bell|
🎼|musical score||music
🎵|musical note||music
🎶|musical notes||music
🎙️|studio microphone||podcast
🎚️|level slider||
🎛️|control knobs||
🎤|microphone||sing karaoke
🎧|headphone|headphones|music
📻|radio||
🎷|saxophone||music
🎸|guitar||music
🎹|musical keyboard|piano|music
🎺|trumpet||music
🎻|violin||music
🪕|banjo||music
🥁|drum||music
📱|mobile phone|iphone|phone smartphone
📲|mobile phone with arrow||
☎️|telephone|phone|
📞|telephone receiver||call
📟|pager||
📠|fax machine|fax|
🔋|battery||
🔌|electric plug|plug|
💻|laptop|computer|
🖥️|desktop computer||
🖨️|printer||
⌨️|keyboard||
🖱️|computer mouse||
🖲️|trackball||
💽|computer disk||
💾|floppy disk|save|
💿|optical disk|cd|
📀|dvd||
🧮|abacus||
🎥|movie camera||film video
🎞️|film frames||
📽️|film projector||
🎬|clapper board|clapper|film
📺|television|tv|
📷|camera||photo
📸|camera with flash||photo
📹|video camera||video
📼|videocassette|vhs|
🔍|magnifying glass tilted left|mag|search find
🔎|magnifying glass tilted right|mag_right|search
🕯️|candle||
💡|light bulb|bulb|idea
🔦|flashlight||
🏮|red paper lantern|lantern|
📔|notebook with decorative cover||
📕|closed book||
📖|open book|book|read
📗|green book||
📘|blue book||
📙|orange book||
📚|books||library read
📓|notebook||
📒|ledger||
📃|page with curl||
📜|scroll||
📄|page facing up||document
📰|newspaper||news
🗞️|rolled-up newspaper||
📑|bookmark tabs||
🔖|bookmark||
🏷️|label||tag
💰|money bag|moneybag|
💴|yen banknote||money
💵|dollar banknote||money
💶|euro banknote||money
💷|pound banknote||money
💸|money with wings||
💳|credit card||payment
🧾|receipt||
💹|chart increasing with yen||
✉️|envelope||letter mail
📧|e-mail|email|mail
📨|incoming envelope||
📩|envelope with arrow||
📤|outbox tray||
📥|inbox tray||
📦|package||box shipping
📫|closed mailbox with raised flag|mailbox|
📮|postbox||
🗳️|ballot box with ballot||vote
✏️|pencil|pencil2|
✒️|black nib||
🖋️|fountain pen||
🖊️|pen||
🖌️|paintbrush||
🖍️|crayon||
📝|memo|pencil_paper|note write
💼|briefcase||work business
📁|file folder|folder|
📂|open file folder||
🗂️|card index dividers||
📅|calendar|date|
📆|tear-off calendar||
🗒️|spiral notepad||
🗓️|spiral calendar||
📇|card index||
📈|chart increasing||growth
📉|chart decreasing||decline
📊|bar chart||statistics
📋|clipboard||
📌|pushpin|pin|
📍|round pushpin||location
📎|paperclip||attachment
🖇️|linked paperclips||
📏|straight ruler||
📐|triangular ruler||
✂️|scissors||cut
🗃️|card file box||
🗄️|file cabinet||
🗑️|wastebasket|trash|delete
🔒|locked|lock|secure
🔓|unlocked|unlock|
🔏|locked with pen||
🔐|locked with key||
🔑|key||password
🗝️|old key||
🔨|hammer||tool
🪓|axe||
⛏️|pick||
⚒️|hammer and pick||
🛠️|hammer and wrench|tools|
🗡️|dagger||
⚔️|crossed swords||
🛡️|shield||
🔧|wrench||tool
🔩|nut and bolt||
⚙️|gear||settings
🗜️|clamp||
⚖️|balance scale|scales|justice
🦯|white cane||
🔗|link||chain
⛓️|chains||
🧰|toolbox||
🧲|magnet||
⚗️|alembic||
🧪|test tube||science
🧫|petri dish||
🧬|dna||
🔬|microscope||science
🔭|telescope||
📡|satellite antenna||
💉|syringe||vaccine
🩸|drop of blood||
💊|pill||medicine
🩹|adhesive bandage||
🩺|stethoscope||doctor
🚪|door||
🛏️|bed||sleep
🛋️|couch and lamp||
🪑|chair||
🚽|toilet||
🚿|shower||
🛁|bathtub||
🪒|razor||
🧴|lotion bottle||
🧷|safety pin||
🧹|broom||
🧺|basket||
🧻|roll of paper||toilet_paper
🧼|soap||
🧽|sponge||
🧯|fire extinguisher||
🛒|shopping cart||
🚬|cigarette|smoking|
⚰️|coffin||
⚱️|funeral urn||
🧿|nazar amulet||
🗿|moai||`],
["symbols","Symbols",`🏧|ATM sign|atm|
🚮|litter in bin sign||
🚰|potable water||
♿|wheelchair symbol|wheelchair|accessibility
🚹|men’s room|mens|
🚺|women’s room|womens|
🚻|restroom||
🚼|baby symbol||
🚾|water closet|wc|
⚠️|warning||alert caution
🚸|children crossing||
⛔|no entry||
🚫|prohibited|no_entry_sign|forbidden
🚳|no bicycles||
🚭|no smoking||
🚯|no littering||
📵|no mobile phones||
🔞|no one under eighteen|underage|
☢️|radioactive||
☣️|biohazard||
⬆️|up arrow|arrow_up|
↗️|up-right arrow||
➡️|right arrow|arrow_right|
↘️|down-right arrow||
⬇️|down arrow|arrow_down|
↙️|down-left arrow||
⬅️|left arrow|arrow_left|
↖️|up-left arrow||
↕️|up-down arrow||
↔️|left-right arrow||
↩️|right arrow curving left||
↪️|left arrow curving right||
⤴️|right arrow curving up||
⤵️|right arrow curving down||
🔃|clockwise vertical arrows||
🔄|counterclockwise arrows button||refresh
🔙|BACK arrow||
🔚|END arrow||
🔛|ON! arrow||
🔜|SOON arrow||
🔝|TOP arrow||
🛐|place of worship||
⚛️|atom symbol||science
🕉️|om||
✡️|star of David||
☸️|wheel of dharma||
☯️|yin yang||balance
✝️|latin cross||
☦️|orthodox cross||
☪️|star and crescent||
☮️|peace symbol||
🕎|menorah||
🔯|dotted six-pointed star||
♈|Aries||zodiac
♉|Taurus||zodiac
♊|Gemini||zodiac
♋|Cancer||zodiac
♌|Leo||zodiac
♍|Virgo||zodiac
♎|Libra||zodiac
♏|Scorpio||zodiac
♐|Sagittarius||zodiac
♑|Capricorn||zodiac
♒|Aquarius||zodiac
♓|Pisces||zodiac
⛎|Ophiuchus||zodiac
🔀|shuffle tracks button|shuffle|
🔁|repeat button|repeat|
🔂|repeat single button||
▶️|play button|play|
⏩|fast-forward button||
⏭️|next track button||
⏯️|play or pause button||
◀️|reverse button||
⏪|fast reverse button|rewind|
⏮️|last track button||
🔼|upwards button||
⏫|fast up button||
🔽|downwards button||
⏬|fast down button||
⏸️|pause button|pause|
⏹️|stop button||
⏺️|record button||
⏏️|eject button||
🎦|cinema||
🔅|dim button||
🔆|bright button||
📶|antenna bars|signal|
📳|vibration mode||
📴|mobile phone off||
♀️|female sign||
♂️|male sign||
✖️|multiply|heavy_multiplication_x|
➕|plus|heavy_plus_sign|add
➖|minus|heavy_minus_sign|
➗|divide|heavy_division_sign|
♾️|infinity||forever
‼️|double exclamation mark|bangbang|
⁉️|exclamation question mark|interrobang|
❓|red question mark|question|
❔|white question mark||
❕|white exclamation mark||
❗|red exclamation mark|exclamation|important
〰️|wavy dash||
💱|currency exchange||
💲|heavy dollar sign||money
⚕️|medical symbol||
♻️|recycling symbol|recycle|
⚜️|fleur-de-lis||
🔱|trident emblem||
📛|name badge||
🔰|Japanese symbol for beginner||
⭕|hollow red circle|o|
✅|check mark button|white_check_mark|done yes ok
☑️|check box with check|ballot_box_with_check|
✔️|check mark|heavy_check_mark|done yes
❌|cross mark|x|no wrong
❎|cross mark button||
➰|curly loop||
➿|double curly loop||
〽️|part alternation mark||
✳️|eight-spoked asterisk||
✴️|eight-pointed star||
❇️|sparkle||
©️|copyright||
®️|registered||
™️|trade mark|tm|trademark
#️⃣|keycap: #|hash|number
*️⃣|keycap: *|asterisk|
0️⃣|keycap: 0|zero|
1️⃣|keycap: 1|one|
2️⃣|keycap: 2|two|
3️⃣|keycap: 3|three|
4️⃣|keycap: 4|four|
5️⃣|keycap: 5|five|
6️⃣|keycap: 6|six|
7️⃣|keycap: 7|seven|
8️⃣|keycap: 8|eight|
9️⃣|keycap: 9|nine|
🔟|keycap: 10|keycap_ten|
🔠|input latin uppercase||
🔡|input latin lowercase||
🔢|input numbers||
🔣|input symbols||
🔤|input latin letters||
🅰️|A button (blood type)|a|
🆎|AB button (blood type)|ab|
🅱️|B button (blood type)|b|
🆑|CL button|cl|
🆒|COOL button|cool_button|
🆓|FREE button|free|
ℹ️|information|info|
🆔|ID button|id|
Ⓜ️|circled M|m|
🆕|NEW button|new|
🆖|NG button|ng|
🅾️|O button (blood type)|o2|
🆗|OK button|ok|
🅿️|P button|parking p_button_blood_type|
🆘|SOS button|sos|help
🆙|UP! button|up|
🆚|VS button|vs|versus
🔴|red circle||
🟠|orange circle||
🟡|yellow circle||
🟢|green circle||
🔵|blue circle||
🟣|purple circle||
🟤|brown circle||
⚫|black circle||
⚪|white circle||
🟥|red square||
🟧|orange square||
🟨|yellow square||
🟩|green square||
🟦|blue square||
🟪|purple square||
🟫|brown square||
⬛|black large square||
⬜|white large square||
🔶|large orange diamond||
🔷|large blue diamond||
🔸|small orange diamond||
🔹|small blue diamond||
🔺|red triangle pointed up||
🔻|red triangle pointed down||
💠|diamond with a dot||
🔘|radio button||
🔳|white square button||
🔲|black square button||`],
["flags","Flags",`🏁|chequered flag|checkered_flag|finish race
🚩|triangular flag||
🎌|crossed flags||
🏴|black flag||
🏳️|white flag||surrender
🏳️‍🌈|rainbow flag|pride|lgbt
🏴‍☠️|pirate flag|jolly_roger|
🇺🇳|flag: United Nations|un|
🇪🇺|flag: European Union|eu|
🇦🇷|flag: Argentina||
🇦🇺|flag: Australia||
🇦🇹|flag: Austria||
🇧🇪|flag: Belgium||
🇧🇷|flag: Brazil||
🇨🇦|flag: Canada||
🇨🇱|flag: Chile||
🇨🇳|flag: China|cn|
🇨🇴|flag: Colombia||
🇨🇿|flag: Czechia||
🇩🇰|flag: Denmark||
🇪🇬|flag: Egypt||
🇫🇮|flag: Finland||
🇫🇷|flag: France|fr|
🇩🇪|flag: Germany|de|
🇬🇷|flag: Greece||
🇮🇳|flag: India||
🇮🇩|flag: Indonesia||
🇮🇪|flag: Ireland||
🇮🇱|flag: Israel||
🇮🇹|flag: Italy|it|
🇯🇵|flag: Japan|jp|
🇰🇪|flag: Kenya||
🇲🇽|flag: Mexico||
🇲🇦|flag: Morocco||
🇳🇱|flag: Netherlands||
🇳🇿|flag: New Zealand||
🇳🇬|flag: Nigeria||
🇳🇴|flag: Norway||
🇵🇰|flag: Pakistan||
🇵🇪|flag: Peru||
🇵🇭|flag: Philippines||
🇵🇱|flag: Poland||
🇵🇹|flag: Portugal||
🇷🇴|flag: Romania||
🇸🇦|flag: Saudi Arabia||
🇸🇬|flag: Singapore||
🇿🇦|flag: South Africa||
🇰🇷|flag: South Korea|kr|
🇪🇸|flag: Spain|es|
🇸🇪|flag: Sweden||
🇨🇭|flag: Switzerland||
🇹🇭|flag: Thailand||
🇹🇷|flag: Türkiye||turkey
🇺🇦|flag: Ukraine|ua|
🇦🇪|flag: United Arab Emirates||
🇬🇧|flag: United Kingdom|gb uk|
🇺🇸|flag: United States|us usa|
🇻🇳|flag: Vietnam||`],
];
const list=(value:string|undefined):readonly string[]|undefined=>{const words=(value??"").split(" ").filter(Boolean);return words.length?Object.freeze(words):undefined;};
function entry(line:string):RichEmojiInput{
 const [emoji,name,codes,keywords,tone]=line.split("|") as [string,string,string?,string?,string?];
 const shortcodes=list(codes),words=list(keywords);
 return Object.freeze({emoji,name,...(shortcodes?{shortcodes}:{}),...(words?{keywords:words}:{}),...(tone==="t"?{tone:true}:{})});
}
/**
 * The built-in English dataset (`breditor/emoji-dataset` version 1). Pass it to `createEmojiCatalog({dataset})`,
 * optionally with localized `names` for the chrome language.
 */
export const emojiDatasetEn:RichEmojiDataset=Object.freeze({
 format:"breditor/emoji-dataset",formatVersion:1,id:`breditor-en-${emojiDataVersion}`,emojiVersion:"15.1",lang:"en",
 categories:Object.freeze(groups.map(([id,label,lines]):RichEmojiCategoryInput=>Object.freeze({id,label,emoji:Object.freeze(lines.split("\n").map(entry))}))),
});
