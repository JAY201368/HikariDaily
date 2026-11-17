import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { parseQuantityText, quantityClaims, quantitySupported, type ProgramQuantity } from '../../src/server/journal/generation/quantities';
import { analysisReasonIssues } from '../../src/server/journal/generation/validation';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { generationFixture } from '../fixtures/journal-generation/synthetic';

const separators=['；',';', '，',',','。','.','！','!','？','?','、','\n','﹔'];
const orders=[(phrase:string,field:string)=>field+phrase,(phrase:string,field:string)=>phrase+field];
const spellings=[
    {rounded:'24.1',raw:'24134.87522',under:'24',over:'25',unit:'公里'},
    {rounded:'二十四点一',raw:'二万四千一百三十四点八七五二二',under:'二十四',over:'二十五',unit:'千米'},
];
const visibilityCases=separators.flatMap(separator=>orders.flatMap((order,orderIndex)=>spellings.flatMap((spelling,spellingIndex)=>[
    {name:'rounded',phrase:`约${spelling.rounded}${spelling.unit}`,pass:true},
    {name:'raw-exact',phrase:`恰好${spelling.raw}米`,pass:true},
    {name:'rounded-exact',phrase:`精确${spelling.rounded}${spelling.unit}`,pass:false},
    {name:'strict-upper',phrase:`不足${spelling.over}${spelling.unit}`,pass:true},
    {name:'strict-upper-false',phrase:`不足${spelling.under}${spelling.unit}`,pass:false},
    {name:'inclusive-lower',phrase:`至少${spelling.under}${spelling.unit}`,pass:true},
    {name:'inclusive-lower-false',phrase:`至少${spelling.over}${spelling.unit}`,pass:false},
    {name:'unit-mismatch',phrase:`约${spelling.rounded}米每秒`,pass:false},
].map(row=>({...row,name:`${row.name}/${JSON.stringify(separator)}/${orderIndex}/${spellingIndex}`,text:`物理等级留空${separator}${order(row.phrase,'能见度')}，整理远近层次。`})) )));

describe('normalized quantity phrase grammar', () => {
    it('keeps clauses, tokens and clocks in one normalized coordinate system', () => {
        const source='风险资格未知，物理等级留空；不足两分钟。１２：３４；约２４．１ｋｍ能见度';
        const parsed=parseQuantityText(source);
        expect(parsed.text).toBe('风险资格未知,物理等级留空;不足两分钟。12:34;约24.1km能见度');
        expect(parsed.clocks).toEqual([{text:'12:34',index:parsed.text.indexOf('12:34'),end:parsed.text.indexOf('12:34')+5}]);
        expect(parsed.claims).toEqual([
            {field:'duration',value:2,unit:'min',approximate:true,exact:false,digits:0,comparison:'lt',index:parsed.text.indexOf('两')},
            {field:'visibility',value:24.1,unit:'km',approximate:true,exact:false,digits:1,comparison:'eq',index:parsed.text.indexOf('24.1')},
        ]);
        expect(parsed.clauses.map(clause=>parsed.text.slice(clause.index,clause.end))).toEqual(parsed.clauses.map(clause=>clause.text));
    });
    it.each(['一张照片，两侧留边。','物理等级留空；拍一张细节。','能见度未知，向两侧比较画面。','用一条线引导视线，两侧留白。'])('keeps ordinary action counters as prose: %s', text => {
        expect(quantityClaims(text)).toEqual([]);
    });
    it.each(['不足两分钟','两分钟窗口','约二米每秒风速','能见度二十四公里','直射占比百分之八十'])('keeps explicit weather and duration Chinese quantities: %s', text => {
        expect(quantityClaims(text)).toHaveLength(1);
    });
    it('recognizes complete unit spans and the distinct AOD wavelength qualifier', () => {
        expect(quantityClaims('总短波辐射５００ Ｗ／ｍ²；５５０纳米ＡＯＤ为０．１０。').map(({field,value,unit})=>({field,value,unit}))).toEqual([
            {field:'shortwaveRadiation',value:500,unit:'W/m2'}, {field:'wavelength',value:550,unit:'nm'}, {field:'aerosolOpticalDepth550',value:.1,unit:'1'},
        ]);
        expect(quantityClaims('方位10—20度').map(({field,value,unit})=>({field,value,unit}))).toEqual([
            {field:'azimuth',value:10,unit:'deg'},{field:'azimuth',value:20,unit:'deg'},
        ]);
    });
    it('retains explicit historical field copulas and omitted native level units', () => {
        expect(quantityClaims('整体模型为3级；局部峰值亦3但范围不同。').map(({field,value,unit})=>({field,value,unit}))).toEqual([
            {field:'overallLevel',value:3,unit:'level'},{field:'peakLevel',value:3,unit:'level'},
        ]);
        expect(quantityClaims('风速亦24.1公里能见度')[0].field).toBe('unknown');
    });
    it.each(['风速约24.1公里能见度','能见度与风速二米每秒','窗口风速两分钟','两分钟风速窗口','剩余窗口总时长两分钟','风速不足至少二米每秒'])('rejects conflicting fields or comparisons: %s', text => {
        expect(quantityClaims(text).some(claim=>claim.field==='unknown')).toBe(true);
    });
    it('requires fields inside the quantity clause and does not borrow across ASCII/fullwidth punctuation', () => {
        for (const separator of separators) {
            expect(quantityClaims(`能见度${separator}约24.1公里`)[0].field).toBe('unknown');
            expect(quantityClaims(`约24.1公里${separator}能见度`)[0].field).toBe('unknown');
            expect(quantityClaims(`物理等级留空${separator}不足两分钟`)[0].field).toBe('duration');
        }
    });
    it('does not reuse a field bound to another quantity as a duration or native-unit permission', () => {
        expect(quantityClaims('风速二米每秒且不足两分钟').map(claim=>claim.field)).toEqual(['windSpeed','duration']);
        for (const text of ['直射占比80成','能见度24.1miles','能见度24.1公里/小时','能见度24.1公里米','直射占比百分之八十米','直射占比80%%'])
            expect(quantityClaims(text).some(claim=>claim.field==='unknown'||!claim.unit),text).toBe(true);
        expect(quantityClaims('总短波约0使细节受限')[0]).toMatchObject({field:'shortwaveRadiation',unit:'W/m2'});
    });
});

describe('scoped numeric phrase combination matrix', () => {
    let models: ReturnType<typeof prepareJournalModels>, opportunityId: string, range: {start:string;end:string};
    beforeAll(() => {
        const input=generationFixture('quantity-grammar-matrix');
        input.evidence.series.filter(series=>series.field==='visibility').forEach(series=>series.samples.forEach(sample=>sample.value=24134.87522));
        models=prepareJournalModels(input);
        opportunityId=models.photography.opportunities.find(opportunity=>opportunity.goal==='distant-layers')!.id;
        const window=models.photography.windows.find(window=>window.opportunityId===opportunityId)!;
        range=models.photography.components.find(component=>Date.parse(component.range.start)>=Date.parse(window.range.start)&&Date.parse(component.range.end)<=Date.parse(window.range.end))!.range;
    });
    it.each(visibilityCases)('$name', ({text,pass}) => {
        expect(analysisReasonIssues(text,models,opportunityId,[range]).includes('analysis-unsupported-number'),text).toBe(!pass);
    });
    it('validates equivalent fields on either side of the value without changing field or unit support', () => {
        const hardOpportunity=models.photography.opportunities.find(opportunity=>opportunity.goal==='hard-light-portrait')!;
        const hardWindow=models.photography.windows.find(window=>window.opportunityId===hardOpportunity.id)!;
        const hardRange=models.photography.components.find(component=>Date.parse(component.range.start)>=Date.parse(hardWindow.range.start)&&Date.parse(component.range.end)<=Date.parse(hardWindow.range.end))!.range;
        for (const [field,phrase] of [['风速','二米每秒'],['直射占比','约百分之八十'],['气温','12摄氏度'],['能见度','约２４．１ｋｍ']]) {
            for (const order of orders) {
                const text=order(phrase,field)+'，稳住机位。';
                const pass=field!=='气温'; // The fixture has no temperature series.
                expect(analysisReasonIssues(text,models,hardOpportunity.id,[hardRange]).includes('analysis-unsupported-number'),text).toBe(!pass);
            }
        }
        for (const text of ['风速约24.1公里能见度','约24.1公里风速','能见度约80%直射占比','24.1miles能见度','风速未知但550纳米'])
            expect(analysisReasonIssues(text,models,opportunityId,[range]),text).toContain('analysis-unsupported-number');
    });
    it('uses real equality and ordered bounds for both numeral systems and field orders', () => {
        const support: ProgramQuantity={field:'windSpeed',value:2,unit:'m/s',range,pointId:'local',evidenceIds:[],origin:'sample',nativeStatistic:'instant',precision:null};
        const forms=[['二','米每秒'],['2','m/s']];
        for (const [number,unit] of forms) for (const order of orders) for (const [prefix,suffix,pass] of [
            ['恰好','',true],['不足','',false],['超过','',false],['至少','',true],['至多','',true],['','以下',true],['','以上',true],
        ] as const) {
            const text=order(prefix+number+unit+suffix,'风速');
            expect(quantitySupported(quantityClaims(text)[0],[support]),text).toBe(pass);
        }
        const rounded={...support,value:2,origin:'program' as const,precision:1};
        expect(quantitySupported(quantityClaims('风速恰好2米每秒')[0],[rounded])).toBe(false);
        expect(quantitySupported(quantityClaims('风速不足2.1米每秒')[0],[rounded])).toBe(false);
    });
    it('shares normalized clocks with semantic validation and never treats their digits as quantities', () => {
        const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(models.photography.windows.find(window=>window.opportunityId===opportunityId)!.range.start));
        const fullwidth=time.replace(/\d/gu,digit=>String.fromCharCode(digit.charCodeAt(0)+0xfee0)).replace(':','：');
        expect(analysisReasonIssues(`窗口从${fullwidth}开始；整理远近层次。`,models,opportunityId)).toEqual([]);
        expect(analysisReasonIssues('窗口从２３：５９开始；整理远近层次。',models,opportunityId)).toContain('analysis-unsupported-time');
        expect(quantityClaims(`窗口从${fullwidth}开始`)).toEqual([]);
    });
});

describe('duration phrase combinations stay in the actual opportunity window', () => {
    it('isolates prior fields and keeps total, remaining, exact and strict comparisons distinct', () => {
        const models=prepareJournalModels(generationFixture('duration-phrase-matrix'));
        const opportunity=models.photography.opportunities[0], window=models.photography.windows.find(window=>window.opportunityId===opportunity.id)!;
        const start=Date.parse(window.range.start);
        window.range={start:window.range.start,end:new Date(start+112005).toISOString()};
        window.remainingRange={start:new Date(start+82005).toISOString(),end:window.range.end};
        const check=(text:string)=>analysisReasonIssues(text,models,opportunity.id,[window.range]);
        for (const separator of separators) for (const number of ['2','两']) for (const order of orders) {
            const text=`风险资格未知，物理等级留空${separator}${order(`不足${number}分钟`,'窗口')}仅宜定点取远景轮廓。`;
            expect(check(text),text).toEqual([]);
            const wrong=`物理等级留空${separator}${order(`恰好${number}分钟`,'窗口')}，整理边缘。`;
            expect(check(wrong),wrong).toContain('analysis-unsupported-number');
        }
        for (const text of ['不足两分钟仅宜定点取远景轮廓。','不足两分钟窗口；整理边缘。','仅两分钟窗口；整理边缘。','剩余恰好0.5分钟；整理边缘。','恰好零点五分钟剩余窗口；整理边缘。','总时长超过一分钟；整理边缘。']) expect(check(text),text).toEqual([]);
        for (const text of ['剩余约两分钟；整理边缘。','窗口恰好0.5分钟；整理边缘。','剩余超过一分钟；整理边缘。','风速不足两分钟；整理边缘。','不足两分钟风速；整理边缘。','窗口两分钟整；整理边缘。']) expect(check(text),text).toContain('analysis-unsupported-number');
        window.remainingRange=null;
        expect(check('不足一分钟剩余窗口；整理边缘。')).toContain('analysis-unsupported-number');
        expect(analysisReasonIssues('不足两分钟窗口；整理边缘。',models,'other-opportunity',[window.range])).toContain('analysis-unsupported-number');
    });
});

describe('local ownership and coordinated quantity predicates', () => {
    const pairs = [
        {field:'visibility',label:'能见度',number:'24.1',unit:'公里',value:24.1},
        {field:'aerosolOpticalDepth550',label:'AOD',number:'0.11',unit:'',value:.11},
        {field:'windSpeed',label:'风速',number:'2',unit:'米每秒',value:2},
    ];
    const phrase = (pair: typeof pairs[number], after: boolean) => after ? `${pair.number}${pair.unit}${pair.label}` : `${pair.label}${pair.number}${pair.unit}`;
    for (const left of pairs) for (const right of pairs.filter(pair=>pair!==left)) {
        for (const connector of ['与','和','及']) for (const leftAfter of [true,false]) for (const rightAfter of [true,false]) {
            const text=phrase(left,leftAfter)+connector+phrase(right,rightAfter);
            it(`assigns each field its own value in ${text}`, () => {
                expect(quantityClaims(text).map(({field,value})=>({field,value}))).toEqual([
                    {field:left.field,value:left.value},{field:right.field,value:right.value},
                ]);
            });
        }
    }
    it.each(['均为','都为','同为'])('expands the shared predicate %s into independently checked fields', predicate => {
        for (const unit of ['级','档']) for (const number of ['3','三']) for (const modifier of ['','约','不足','恰好']) {
            const claims=quantityClaims(`整体模型与峰值${predicate}${modifier}${number}${unit}`);
            expect(claims.map(claim=>claim.field)).toEqual(['overallLevel','peakLevel']);
            expect(claims.map(claim=>claim.unit)).toEqual(['level','level']);
            expect(claims.every(claim=>claim.value===3)).toBe(true);
            expect(claims[0].comparison).toBe(modifier==='不足'?'lt':'eq');
            expect(claims[0].exact).toBe(modifier==='恰好');
        }
    });
    it.each(['与','和','、',',','，'])('pairs explicit respective fields and values using %s', separator => {
        for (const units of [['级','级'],['','档']]) {
            const text=`整体${separator}峰值分别为3${units[0]}${separator}4${units[1]}`;
            expect(quantityClaims(text).map(({field,value,unit})=>({field,value,unit}))).toEqual([
                {field:'overallLevel',value:3,unit:'level'},{field:'peakLevel',value:4,unit:'level'},
            ]);
        }
        expect(quantityClaims(`能见度${separator}风速分别为24.1公里${separator}2米每秒`).map(claim=>claim.field)).toEqual(['visibility','windSpeed']);
    });
    it.each([
        '整体与峰值3级','整体与峰值均3级和4级','整体峰值均为3级','整体峰值分别为3级和4级','整体与峰值分别为3级',
        '整体与峰值分别为3级和4级和5级','整体与峰值3级和4级',
        '窗口风速两分钟','两分钟风速窗口','风速约24.1公里能见度',
        '剩余窗口总时长两分钟','风速不足至少2米每秒',
    ])('keeps ambiguous or conflicting bindings invalid in %s', text => {
        expect(quantityClaims(text).some(claim=>claim.field==='unknown')).toBe(true);
    });
    it('keeps respective modifiers attached to their own value', () => {
        const claims=quantityClaims('整体和峰值分别恰好3级和约4级');
        expect(claims.map(claim=>[claim.field,claim.exact,claim.approximate])).toEqual([
            ['overallLevel',true,false],['peakLevel',false,true],
        ]);
        expect(quantityClaims('整体与峰值分别不足3级和4级').map(claim=>claim.comparison)).toEqual(['lt','lt']);
    });
    it('isolates qualitative predicates and retains metric dimensions', () => {
        expect(quantityClaims('约14分钟且窗口短')[0]).toMatchObject({field:'duration',value:14});
        expect(quantityClaims('整体晚霞模型为3级而峰值局部短促')[0]).toMatchObject({field:'overallLevel',value:3});
        for (const predicate of ['支持','支撑','利于','使']) {
            expect(quantityClaims(`24.1公里能见度与AOD 0.11${predicate}远层分离`)[1]).toMatchObject({field:'aerosolOpticalDepth550',unit:'1',value:.11});
            expect(quantityClaims(`短波预报为0${predicate}细节受限`)[0]).toMatchObject({field:'shortwaveRadiation',unit:'W/m2',value:0});
        }
        expect(quantityClaims('短波预报为0瓦/平方米')[0]).toMatchObject({field:'shortwaveRadiation',unit:'W/m2',value:0});
        expect(quantityClaims('约80分钟满足着色条件')[0]).toMatchObject({field:'activeDuration',unit:'min',value:80});
        expect(quantityClaims('着色面积时间积约70天空比例×分钟')[0]).toMatchObject({field:'colouredAreaTime',unit:'sky-fraction*min',value:70});
        expect(quantityClaims('本窗口整体等级3级')[0].localScope).toBe(true);
    });
});
