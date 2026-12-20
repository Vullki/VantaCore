/** About 729 common English words (lowercase). Engine data: a repeated lowercase term outside this set reads as an invented name. */
const WORDS = `
the be to of and a in that have i it for not on with he as you do at
this but his by from they we say her she or an will my one all would there their what
so up out if about who get which go me when make can like time no just him know take
people into year your good some could them see other than then now look only come its over think also
back after use two how our work first well way even new want because any these give day most us
is are was were been being has had did does done said says made makes making went going gone got
getting gets came coming took taken taking saw seen looked looking used using uses thought thinking knew known wanted wants
gave given giving found find finds finding told tell tells asked ask asks seemed seem seems felt feel feels tried
try tries trying left leave leaves called call calls many much more very too really always never often sometimes again
still already yet ever once twice here where why while before during until since though although whether either neither both
each every another such same different own few little long great small large big high old young next last early
late right wrong true false sure able possible important main whole thing things something nothing anything everything someone anyone everyone
man woman men women child children world life hand part place case week month night point home water room mother
area money story fact lot book eye job word business issue side kind head house service friend father power hour
game line end member law car city community name team minute idea body information face others level office door health
person art war history party result morning reason research girl guy moment air teacher force education example examples post posts
account accounts happened happen happens built build builds building run runs ran running set sets setting start started starts stop
stopped ended keep kept keeps let lets put puts show showed shown shows move moved moves turn turned turns help
helped helps need needed needs change changed changes play played plays read reads write writes wrote written open opened close
closed add added adds remove removed check checked checks test tests tested fix fixed fixes update updated updates create created
creates delete deleted save saved send sent yes okay ok sorry please thanks thank hello hey maybe probably actually basically
simply quite rather almost enough less least best better worse worst far near around between through without within against among
across along behind below above under off down away together else instead anyway second third three four five six seven
eight nine ten hundred thousand million number numbers file files code lines page pages text names list lists item items
data type types form forms order orders value values state states step steps plan plans task tasks user users session
sessions message messages question questions answer answers problem problems points ways cases parts group groups levels system systems program programs
process processes today tomorrow yesterday weeks days years months hours minutes seconds times soon later looks likes liked love loved
hate hated believe mean means meant consider expect suppose should might must may shall cannot dont doesnt didnt isnt arent
wasnt werent wont wouldnt couldnt shouldnt cant havent hasnt hadnt whose whom those bad nice fine ready full free easy
hard simple clear real certain special major final current recent previous general public private local seeing watch watching hear hearing
listen listening talk talking speak speaking telling asking answering wanting needing liking working works worked front top bottom middle center
inside outside happy sad glad fun cool awesome amazing perfect wonderful terrible become becomes became began begin begins beyond bring
brings brought bit scare scared platform platforms official officially specific popular available common similar entire total actual usual normal natural
personal professional social national international political economic financial medical legal human physical mental digital online basic various several particular modern
single double additional original standard necessary difficult useful careful quick quickly slow slowly angry afraid worried tired busy alone safe
dangerous strong weak heavy light dark bright cold hot warm deep wide narrow thick thin rich poor cheap expensive clean
dirty quiet loud empty fresh smooth rough sharp soft
`
export const COMMON_ENGLISH_WORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter(Boolean))
