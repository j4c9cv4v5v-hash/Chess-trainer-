const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");
const html = process.env.CHESS_TEST_HTML || readFileSync("index.html", "utf8");
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function harness() {
  function node() {
    const classes = new Set();
    const result = { children: [], hidden: false, dataset: {}, style: {},
      classList: { add(...keys) { keys.forEach(k=>classes.add(k)); },
        remove(k) { classes.delete(k); }, contains(k) { return classes.has(k); },
        toggle(k, on) { on ? classes.add(k) : classes.delete(k); } },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      querySelectorAll() { return this.children; },
      setAttribute() {},
    };
    Object.defineProperty(result,"innerHTML",{set() { result.children = []; }});
    return result;
  }
  const nodes = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,key]) => [key, node()]));
  const stored = new Map();
  const ctx = vm.createContext({
    document: { getElementById(key) {
      assert.ok(nodes[key], "missing element: " + key); return nodes[key];
    }, querySelectorAll() { return Object.values(nodes); }, createElement: node, addEventListener() {} },
    localStorage: { getItem: k => stored.get(k), setItem: (k,v) => stored.set(k,v), removeItem: k => stored.delete(k) },
    window: { scrollTo() {} }, confirm: () => true, alert() {},
    TextEncoder, TextDecoder, atob, btoa, setTimeout: fn => fn(),
  });
  vm.runInContext(source, ctx, {filename:"index.html"});
  return { nodes, stored, app: command => vm.runInContext(command, ctx) };
}
function clickAt(nodes, id, row, col) {
  nodes[id].children[row*8+col].onclick();
}

test("original first stage still requires 3 correct moves", () => {
  const {app,nodes}=harness();
  app("openLevel1(); openPieceLesson('rook'); startPractice()");
  for (let i=0;i<3;i++) {
    const {row,col}=app("piecePosition");
    clickAt(nodes,"chessBoard",row,col===0?1:col-1);
  }
  assert.match(JSON.stringify(app("getProgress()")), /rook/);
});

test("special moves: retry, confirm, unlock, preserve legacy saves", () => {
  const { app, nodes, stored } = harness();
  stored.set("chessTrainerProgress", JSON.stringify({completedPieces:["king","queen","rook","bishop","knight","pawn"]}));
  app("showLevels(); openLevel2(); openSpecialLesson('castling'); startSpecialPractice()");
  const col = app('specialChallenge.side === "king" ? 6 : 2');
  assert.equal(nodes.specialActions.hidden,true);
  assert.equal(nodes.level3Card.classList.contains("locked"),true);
  clickAt(nodes,"specialBoard",7,col);
  assert.equal(nodes.specialActions.hidden,false);
  assert.equal(app("getProgress().completedSpecialMoves.length"),0);
  app("startSpecialPractice(true)");
  clickAt(nodes,"specialBoard",7,col===6?2:6);
  app("completeCurrentSpecialMove(); openSpecialLesson('promotion'); startSpecialPractice()");
  clickAt(nodes,"specialBoard",0,app("specialChallenge.promotionSquare.col"));
  app("choosePromotion('knight')");
  assert.equal(app("specialChallenge.promotedTo"),"knight");
  app("completeCurrentSpecialMove(); openSpecialLesson('enPassant'); startSpecialPractice()");
  const enemy = app("specialChallenge.enemyPawn");
  assert.equal(nodes.specialBoard.children[enemy.row*8+enemy.col].textContent,"♙");
  assert.ok(nodes.specialBoard.children[enemy.row*8+enemy.col].classList.contains("matching-pawn"));
  const target = app("specialChallenge.target");
  clickAt(nodes,"specialBoard",target.row,target.col);
  assert.equal(nodes.specialBoard.children[enemy.row*8+enemy.col].textContent,"");
  app("completeCurrentSpecialMove(); showLevels()");
  assert.equal(nodes.level3Card.classList.contains("locked"),false);
});

test("stages 3–8 unlock in order and survive save/export/import", () => {
  const {app,nodes}=harness();
  app("saveProgress({completedPieces:Object.keys(pieces),completedSpecialMoves:Object.keys(specialMoves)}); showLevels()");
  app("openFutureLevel(4)");
  assert.ok(nodes.futureScreen.classList.contains("active"));
  app("openFutureLevel(3); beginCoursePractice()");
  const pick = (coord) => nodes.courseBoard.children.find(button => button.dataset.square===coord).onclick();
  pick(app("currentCourseQuestion().answer"));
  app("nextCourseQuestion()");
  pick(app("Object.keys(currentCourseQuestion().board).find(s => s !== currentCourseQuestion().answer && s !== currentCourseQuestion().source)"));
  assert.equal(app("courseSession.streak"),0);
  app("nextCourseQuestion()");
  for(let i=0;i<4;i++){
    pick(app("currentCourseQuestion().answer"));
    app("nextCourseQuestion()");
  }
  assert.match(nodes.courseDoneHeading.textContent,/3/);
  for(let level=4;level<=8;level++){
    nodes.courseNextStage.onclick();
    app("beginCoursePractice()");
    const count=app("courseData[courseSession.level].quiz.length");
    for(let i=0;i<count;i++){
      const correct = app("currentCourseQuestion().options[currentCourseQuestion().correct]");
      const wrong = nodes.courseOptions.children.find(button => button.textContent!==correct);
      wrong.onclick();
      assert.equal(nodes.courseNext.hidden,true);
      nodes.courseOptions.children.find(button => button.textContent===correct).onclick();
      app("nextCourseQuestion()");
    }
  }
  assert.match(nodes.courseDoneHeading.textContent,/סיימת/);
  app("showLevels(); generateSaveCode()");
  assert.equal(nodes.overallProgressText.textContent,"100%");
  const save=nodes.exportSaveCode.value;
  app("resetProgress()");
  nodes.importSaveCode.value=save;
  app("importSaveCode(); showLevels()");
  assert.equal(nodes.overallProgressText.textContent,"100%");
});

test("stage 2 lessons show the opponent's physical move before the player's and replay without advancing progress", () => {
  const {app,nodes}=harness();
  const square=key=>nodes.specialDemoBoard.children.find(child=>child.dataset.square===key);
  const glyph=key=>square(key).children[0]?.textContent;
  app("saveProgress({completedPieces:Object.keys(pieces)}); openLevel2(); openSpecialLesson('enPassant')");
  assert.equal(glyph("d7"),"♟");
  assert.equal(glyph("e5"),"♙");
  assert.match(nodes.specialDemoNext.textContent,/היריב/);
  app("advanceSpecialDemo()");
  assert.equal(glyph("d7"),undefined);
  assert.equal(glyph("d5"),"♟");
  assert.ok(square("d5").classList.contains("demo-destination"));
  assert.match(nodes.specialDemoStep.textContent,/השחור/);
  app("advanceSpecialDemo()");
  assert.equal(glyph("d5"),undefined);
  assert.equal(glyph("d6"),"♙");
  assert.match(nodes.specialDemoExplanation.textContent,/רק מיד/);
  assert.equal(nodes.specialDemoNext.hidden,true);
  app("replaySpecialDemo()");
  assert.equal(glyph("d7"),"♟");
  assert.equal(glyph("d6"),undefined);

  app("openSpecialLesson('castling'); advanceSpecialDemo(); advanceSpecialDemo()");
  assert.equal(glyph("g1"),"♔");
  assert.equal(glyph("f1"),"♖");
  assert.equal(nodes.specialDemoVariants.hidden,false);
  app("selectSpecialDemo('long'); advanceSpecialDemo(); advanceSpecialDemo()");
  assert.equal(glyph("c1"),"♔");
  assert.equal(glyph("d1"),"♖");

  app("openSpecialLesson('promotion'); advanceSpecialDemo()");
  assert.equal(glyph("h6"),"♚");
  assert.equal(glyph("a7"),"♙");
  app("advanceSpecialDemo()");
  assert.equal(glyph("a7"),undefined);
  assert.equal(glyph("a8"),"♕");
  assert.equal(nodes.specialDemoVariants.hidden,true);
  assert.equal(app("getProgress().completedSpecialMoves.length"),0);
  app("startSpecialPractice()");
  assert.ok(nodes.specialPracticeScreen.classList.contains("active"));
});
