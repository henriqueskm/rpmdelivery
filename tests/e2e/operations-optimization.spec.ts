import {test,expect,type Page} from "@playwright/test";
test.use({timezoneId:"America/Sao_Paulo"});
/** The eight most urgent of the busy scenario. */
const BUSY=["2089","2179","2269","2359","2449","2539","2629","2719"];
const epoch=Date.parse("2026-10-12T18:00:00Z");
async function open(page:Page,scenario="opt-urgent",references=["1048","1047","1046"]){
  await page.clock.install({time:new Date(epoch-600000)});await page.clock.pauseAt(new Date(epoch));
  await page.goto(`/preview/operacao?scenario=${scenario}`);
  for(const reference of references)await page.getByRole("checkbox",{name:`Selecionar pedido ${reference}`,exact:true}).check();
  const tab=page.getByRole("tab",{name:/^Montagem/});if(await tab.isVisible())await tab.click();
  // Let the lazily loaded dialog/Suspense settle before pausing timers for the simulated calculation.
  await page.clock.resume();
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Sugerir sequência",exact:true})).toBeVisible();
  const current=await page.evaluate(()=>Date.now());
  await page.clock.pauseAt(new Date(current+1000));
}
const dialog=(page:Page)=>page.getByRole("dialog",{name:"Sugerir sequência",exact:true});
/** Routes live in "Acompanhar rotas" (a modal). */
async function routes(page:Page) {
  const tracker=page.getByRole("dialog",{name:"Acompanhar rotas"});
  if(!(await tracker.isVisible()))await page.locator(".ops-follow-routes").click();
  await expect(tracker).toBeVisible();
}
async function calculate(page:Page){
  await dialog(page).getByRole("button",{name:"Calcular sugestão (demo)"}).click();
  await expect(dialog(page).getByText("Calculando com a matriz simulada…",{exact:true})).toBeVisible();
  await page.clock.runFor(200);
}
test("sugestão explica urgência, compara hipóteses e só aplica após confirmação, sem consumo externo",async({page})=>{
  const errors:string[]=[],external:string[]=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(r.url().startsWith("http")&&(r.method()!=="GET"||new URL(r.url()).hostname!=="127.0.0.1"))external.push(r.url());});
  await open(page);
  const manualBefore=await page.locator(".ops-stop-content strong").allTextContents();
  await calculate(page);
  await expect(dialog(page).getByRole("region",{name:"Nova sequência"}).locator("li").first()).toContainText("#1047");
  await expect(dialog(page).getByRole("region",{name:"Recomendação"})).toContainText("Evita 1 atraso previsto");
  await expect(dialog(page).getByRole("region",{name:"Riscos de prazo"})).toContainText("inferior a 1 min");
  await expect(page.locator('.ops-opt-metric[data-tone="gain"]')).toContainText("1 atraso evitado");
  await expect(page.locator('.ops-opt-metric[data-tone="attention"]')).toContainText("+100 m");
  await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toHaveCount(0);
  await expect(dialog(page).getByRole("region",{name:"Ordem sugerida"})).toHaveCount(0);
  await dialog(page).getByText("Ver comparação detalhada",{exact:true}).click();
  const proposed=dialog(page).getByRole("region",{name:"Ordem sugerida"});
  await expect(proposed).toContainText("0 com atraso previsto");
  await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toContainText("1 com atraso previsto");
  expect(await page.locator(".ops-stop-content strong").allTextContents()).toEqual(manualBefore);
  const expectedOrder=await proposed.locator("li > strong").allTextContents();
  await dialog(page).getByRole("button",{name:"Aplicar sequência"}).click();
  await expect(page.locator(".ops-stop-content strong")).toHaveText(expectedOrder);
  await page.getByRole("button",{name:"Atribuir rota (demo)"}).click();
  await routes(page);
  await expect(page.getByRole("article",{name:"Rota R-43",exact:true})).toContainText("Em preparação");
  await expect(page.getByRole("article",{name:"Rota R-43",exact:true})).toContainText("Aguardando liberação");
  expect(errors).toEqual([]);expect(external).toEqual([]);
});
test("decisão rápida e detalhes progressivos em 320/375/390/1280/1440 com cores, teclado e hipóteses compactas",async({page})=>{
  await open(page);
  await calculate(page);
  for(const width of [320,375,390,1280,1440]) {
    await page.setViewportSize({width,height:width===1280?800:width===1440?900:844});
    const summary=dialog(page).getByRole("region",{name:"Impacto estimado da sugestão"});
    await expect(summary).toContainText("1 atraso evitado");
    await expect(summary).toContainText("+100 m");
    const bounds=await summary.boundingBox();
    const scroll=await page.locator(".ops-opt-scroll").boundingBox();
    expect(bounds!.y).toBeGreaterThanOrEqual(scroll!.y);
    expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(scroll!.y+scroll!.height);
    await expect(dialog(page).getByRole("region",{name:"Nova sequência"})).toBeVisible();
    await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toHaveCount(0);
    await expect(dialog(page).getByLabel("Saída estimada")).not.toBeVisible();
    await expect(dialog(page).getByLabel("Atendimento por parada (min)")).not.toBeVisible();
    await dialog(page).getByText("Ver comparação detalhada",{exact:true}).press("Enter");
    await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toBeVisible();
    await expect(dialog(page).getByRole("region",{name:"Ordem sugerida"})).toContainText("Retorno estimado");
    await expect(dialog(page).getByRole("region",{name:"Ordem sugerida"})).toContainText("Rua das Acácias, 215");
    await dialog(page).getByText("Ver comparação detalhada",{exact:true}).press("Space");
    await page.locator(".ops-opt-scroll").press("Control+Home");
    await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toHaveCount(0);
    await expect(dialog(page).getByRole("button",{name:"Editar hipóteses",exact:true})).toHaveAttribute("aria-expanded","false");
  }
});
test("oito paradas preservam IDs, mudanças de posição e todos os detalhes sem comparação aberta por padrão",async({page})=>{
  await open(page,"busy",BUSY);await calculate(page);
  const sequence=dialog(page).getByRole("region",{name:"Nova sequência"});
  await expect(sequence.locator("li")).toHaveCount(8);
  const codes=await sequence.locator(".ops-opt-stop strong").allTextContents();
  expect(new Set(codes).size).toBe(8);expect([...codes].sort()).toEqual(BUSY.map(reference=>`#${reference}`));
  expect(await sequence.locator('[data-moved="true"]').count()).toBeGreaterThan(0);
  await expect(dialog(page).getByRole("region",{name:"Ordem manual"})).toHaveCount(0);
  for(const width of [320,375,390,1280,1440]) {
    await page.setViewportSize({width,height:width===1280?800:width===1440?900:844});
    const details=dialog(page).locator(".ops-opt-details summary");
    const bounds=await details.boundingBox(), scroll=await page.locator(".ops-opt-scroll").boundingBox();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(bounds!.y).toBeGreaterThanOrEqual(scroll!.y);
    expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(scroll!.y+scroll!.height);
    await details.press("Enter");
    await expect(details).toBeFocused();
    await expect(dialog(page).getByRole("region",{name:"Ordem sugerida"}).locator("li")).toHaveCount(8);
    await expect(dialog(page).getByRole("region",{name:"Ordem manual"}).locator("li")).toHaveCount(8);
    await details.press("Space");
    await expect(details).toBeFocused();
    await expect(dialog(page).locator(".ops-opt-details")).not.toHaveAttribute("open", "");
    await page.locator(".ops-opt-scroll").press("Control+Home");
  }
});
test("descartar, mudar hipóteses e cancelar cálculo não aplicam proposta obsoleta",async({page})=>{
  await open(page);
  const original=await page.locator(".ops-stop-content strong").allTextContents();
  await calculate(page);
  const edit=dialog(page).getByRole("button",{name:"Editar hipóteses",exact:true});
  if(await edit.isVisible()) await edit.click();
  await dialog(page).getByLabel("Atendimento por parada (min)").fill("3");
  await expect(dialog(page)).toContainText("Dados ou saída estimada mudaram");
  await expect(dialog(page).getByRole("button",{name:"Aplicar sequência"})).toBeDisabled();
  await calculate(page);
  await dialog(page).getByRole("button",{name:"Manter ordem atual",exact:true}).click();
  expect(await page.locator(".ops-stop-content strong").allTextContents()).toEqual(original);
  await expect(page.getByRole("button",{name:"Sugerir sequência",exact:true})).toBeFocused();
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await dialog(page).getByRole("button",{name:"Calcular sugestão (demo)"}).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Remover pedido 1046 da montagem"}).click();
  await page.clock.runFor(500);
  expect(await page.locator(".ops-stop-content strong").count()).toBe(2);
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await expect(dialog(page).getByRole("region",{name:"Ordem sugerida"})).toHaveCount(0);
  await expect(dialog(page).getByRole("button",{name:"Aplicar sequência"})).toBeDisabled();
});
test("aplicar reordenação em PREPARING preserva liberação e bloqueia otimização após saída",async({page})=>{
  await open(page);
  await dialog(page).getByRole("button",{name:"Manter ordem atual",exact:true}).click();
  await page.getByRole("button",{name:"Atribuir rota (demo)"}).click();
  await routes(page);
  const card=page.getByRole("article",{name:"Rota R-43",exact:true});
  await card.getByRole("button",{name:"Liberar retirada",exact:true}).click();
  await card.getByRole("button",{name:"Editar montagem",exact:true}).click();
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await calculate(page);
  await dialog(page).getByText("Ver comparação detalhada",{exact:true}).click();
  const expected=await dialog(page).getByRole("region",{name:"Ordem sugerida"}).locator("li > strong").allTextContents();
  await dialog(page).getByRole("button",{name:"Aplicar sequência"}).click();
  await page.getByRole("button",{name:"Salvar montagem (demo)"}).click();
  await routes(page);
  await expect(card).toContainText("Pronto para retirada");
  await card.getByRole("button",{name:"Visão do motoboy (demo)"}).click();
  const driver=page.getByRole("dialog",{name:"Aplicativo do motoboy"});
  await expect(driver.locator(".ops-courier-deliveries li > strong")).toHaveText(expected.map((text,index)=>`${index+1}. ${text}`));
  await driver.getByRole("button",{name:"Recolhi os pedidos · Iniciar rota"}).click();
  await expect(driver).toContainText("Em rota");
  await page.keyboard.press("Escape");
  await expect(card.getByRole("button",{name:"Editar montagem"})).toHaveCount(0);
  await page.keyboard.press("Escape");
  const tab=page.getByRole("tab",{name:/^Montagem/});if(await tab.isVisible())await tab.click();
  await expect(page.getByRole("button",{name:"Sugerir sequência",exact:true})).toBeDisabled();
});
for(const [scenario,message] of [
  ["opt-impossible","Nenhuma sequência cumpre todos os prazos"],
  ["opt-no-route","Não existe percurso completo"],
  ["opt-unavailable","Simulação de serviço indisponível"],
  ["opt-missing","Faltam coordenadas confirmadas"],
] as const)test(`falha/risco ${scenario} preserva a montagem manual`,async({page})=>{
  await open(page,scenario);
  const before=await page.locator(".ops-stop-content strong").allTextContents();
  await calculate(page);
  await expect(dialog(page)).toContainText(message);
  await dialog(page).getByRole("button",{name:"Manter ordem atual",exact:true}).click();
  expect(await page.locator(".ops-stop-content strong").allTextContents()).toEqual(before);
  await expect(page.getByRole("button",{name:"Atribuir rota (demo)"})).toBeEnabled();
});
test("pico acima de oito é explicado sem truncar; textos longos e controles cabem em 320/375/390",async({page})=>{
  await page.goto("/preview/operacao?scenario=busy");
  await page.locator(".ops-order-group input").first().click();
  const tab=page.getByRole("tab",{name:/^Montagem/});if(await tab.isVisible())await tab.click();
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await expect(dialog(page)).toContainText("Selecione até 8 pedidos");
  await expect(dialog(page).getByRole("button",{name:"Calcular sugestão (demo)"})).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(await page.locator(".ops-sequence li").count()).toBe(30);
  await page.getByLabel("Cenário").selectOption("worst");
  for(const reference of ["1048","WHATSAPP-20261011-PEDIDO-ALMOCO-1284","1046"])await page.getByRole("checkbox",{name:`Selecionar pedido ${reference}`,exact:true}).check();
  const nextTab=page.getByRole("tab",{name:/^Montagem/});if(await nextTab.isVisible())await nextTab.click();
  await page.getByRole("button",{name:"Sugerir sequência",exact:true}).click();
  await dialog(page).getByRole("button",{name:"Calcular sugestão (demo)"}).click();
  await expect(dialog(page).getByRole("region",{name:"Nova sequência"})).toBeVisible();
  await dialog(page).getByText("Ver comparação detalhada",{exact:true}).click();
  for(const width of [320,375,390]){
    await page.setViewportSize({width,height:844});
    await expect(dialog(page)).toContainText("Maria Aparecida de Albuquerque e Vasconcelos");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const button=await dialog(page).getByRole("button",{name:"Manter ordem atual",exact:true}).boundingBox();
    expect(button!.height).toBeGreaterThanOrEqual(44);expect(button!.y+button!.height).toBeLessThanOrEqual(844);
  }
});
