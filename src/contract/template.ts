import { escapeHtml as e, longDate, longDateTime, money, moneyInWords, shortMoney } from "./format";
import { CONTRACT_LOGO_DATA_URL } from "./logo";
import { type ContractAmounts, type ContractClient, type ContractTerms, coverageHtml } from "./terms";

/**
 * Contract document, ported from the studio's Handlebars template
 * (Plantilla-contrato-Veinticuatro-Studio). Every dynamic value is escaped;
 * the only raw HTML is the fixed clause 2.1 text of each plan.
 * Empty values render as a blank line, so a draft doubles as a printable form.
 */
export interface ContractView {
  terms: ContractTerms;
  client: ContractClient | null;
  amounts: ContractAmounts;
  providerEmail: string;
  providerSignature: string | null;
  clientSignature: string | null;
  providerSignedAt: string | null;
  clientSignedAt: string | null;
  clientIp: string | null;
  version: number;
  contractId: string;
}

const CSS = `
@page { size: letter; margin: 2.3cm 2.3cm 2.4cm 2.3cm; }
@page :first { margin-top: 1.6cm; }
:root { --ink:#151515; --mute:#6b6b6b; --hair:#cfcfcf; --line:#8d8d8d; --soft:#f4f3f1; }
* { box-sizing: border-box; }
html { font-family: "Inter", sans-serif; font-size: 9.4pt; color: var(--ink); line-height: 1.52; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; }
.contrato { max-width: 17cm; margin: 0 auto; }
@media screen { body { background: #e9e8e5; padding: 24px 0; } .contrato { background: #fff; padding: 1.6cm 2.3cm 2.4cm; box-shadow: 0 1px 8px rgba(0,0,0,.08); max-width: 21.59cm; } }
@media screen and (max-width: 640px) { body { padding: 0; } .contrato { padding: 24px 18px; } }
.brand { text-align: center; padding-bottom: 14pt; }
.brand img { height: 2.2cm; }
.brand .op { margin-top: 9pt; font-family: "Montserrat"; font-size: 6.8pt; letter-spacing: .32em; text-transform: uppercase; color: var(--mute); }
h1 { font-family: "Montserrat"; font-weight: 500; font-size: 15pt; letter-spacing: .06em; text-align: center; margin: 16pt 0 3pt; line-height: 1.25; }
.rule { width: 1.6cm; border-top: .8pt solid var(--ink); margin: 12pt auto 16pt; }
h2 { font-family: "Montserrat"; font-weight: 600; font-size: 7.6pt; letter-spacing: .26em; text-transform: uppercase; margin: 20pt 0 8pt; padding-bottom: 5pt; border-bottom: .6pt solid var(--hair); break-after: avoid; }
h2 .n { color: var(--mute); font-weight: 500; margin-right: 6pt; }
.lab { display: block; font-family: "Montserrat"; font-size: 6.4pt; letter-spacing: .16em; text-transform: uppercase; color: var(--mute); margin-bottom: 6pt; }
.field { display: block; min-height: 15pt; border-bottom: .6pt solid var(--line); padding: 0 2pt 1pt; }
.field:empty::before { content: "\\00a0"; }
.field.inline { display: inline-block; min-width: 3.3cm; vertical-align: -3pt; }
.check { display: inline-block; width: 9pt; height: 9pt; border: .7pt solid var(--ink); margin: 0 4pt 0 0; vertical-align: -1pt; position: relative; }
.check.on::after { content: ""; position: absolute; inset: 1.6pt; background: var(--ink); }
.opts .o { margin-right: 13pt; white-space: nowrap; }
.mxn { font-family: "Montserrat"; font-size: 7pt; color: var(--mute); }
table.data { width: 100%; border-collapse: collapse; margin-bottom: 4pt; }
table.data tr { break-inside: avoid; }
table.data td { padding: 8pt 10pt 2pt 0; vertical-align: bottom; }
.fixed { display: block; border-bottom: .6pt solid var(--line); min-height: 15pt; padding: 0 2pt 1pt; }
.money { width: 100%; border-collapse: collapse; margin: 10pt 0 2pt; background: var(--soft); }
.money td { padding: 10pt 12pt 9pt; width: 33.3%; vertical-align: bottom; }
.money td + td { border-left: .6pt solid #e0ded9; }
.money.cloud { margin: 2pt 0 8pt 26pt; width: calc(100% - 26pt); }
.money.cloud td { width: 50%; }
.price { white-space: nowrap; font-weight: 600; }
table.items { width: 100%; border-collapse: collapse; margin: 4pt 0 2pt; font-size: 8.6pt; }
table.items td { padding: 3pt 6pt 3pt 0; border-bottom: .5pt solid var(--hair); }
table.items td.r { text-align: right; white-space: nowrap; }
table.items tr.total td { border-bottom: none; font-weight: 600; }
.note { font-size: 7.8pt; color: var(--mute); margin-top: 3pt; }
.cl { margin: 0 0 11pt; }
.cl h3 { font-family: "Montserrat"; font-weight: 600; font-size: 7.8pt; letter-spacing: .14em; text-transform: uppercase; margin: 0 0 4pt; }
.cl h3 .n { color: var(--mute); font-weight: 500; margin-right: 5pt; }
p { margin: 0 0 5pt; text-align: justify; hyphens: auto; }
.cl ol { margin: 0 0 5pt; padding: 0; list-style: none; }
.cl ol > li { padding-left: 26pt; margin-bottom: 4pt; text-align: justify; hyphens: auto; }
.cl ol > li::before { content: attr(data-n); display: inline-block; width: 26pt; margin-left: -26pt; color: var(--mute); font-family: "Montserrat"; font-size: 7.4pt; }
strong { font-weight: 600; }
.close { margin-top: 12pt; break-inside: avoid; }
.sig { width: 100%; border-collapse: collapse; margin-top: 10pt; }
.sig td { width: 50%; padding: 0 16pt; text-align: center; vertical-align: bottom; }
.sigbox { height: 1.5cm; display: flex; align-items: flex-end; justify-content: center; }
.sigbox img { max-height: 1.45cm; max-width: 6cm; }
.sig .line { border-top: .7pt solid var(--ink); margin-bottom: 6pt; }
.sig .who { font-family: "Montserrat"; font-size: 7pt; letter-spacing: .2em; text-transform: uppercase; }
.sig .nm { font-size: 8.2pt; margin-top: 10pt; min-height: 12pt; }
.sig .cap { font-size: 7pt; color: var(--mute); margin-top: 2pt; }
.evidence { margin-top: 16pt; padding-top: 6pt; border-top: .5pt solid var(--hair); font-size: 7pt; color: var(--mute); break-inside: avoid; }
.evidence p { text-align: left; margin: 0 0 2pt; }
`;

const check = (on: boolean) => `<span class="check${on ? " on" : ""}"></span>`;
const field = (value: string | null | undefined) => `<span class="field">${e(value ?? "")}</span>`;
const inlineField = (value: string | null | undefined, style = "") =>
  `<span class="field inline"${style ? ` style="${style}"` : ""}>${e(value ?? "")}</span>`;

function productsBlock(view: ContractView): string {
  const { client, amounts } = view;
  const note = `<div class="note">Los productos físicos se pagan por separado y al 100 % al aprobar su diseño (cláusula 9); no forman parte del anticipo ni del saldo.</div>`;
  if (!client) {
    return `<span class="lab">Productos físicos · costo adicional</span>
      <span class="o">${check(false)}Fotolibro</span>
      <span class="o">${check(false)}Cuadro(s)</span>
      <span class="o">${check(false)}Otro ${inlineField("", "min-width:2.4cm")}</span>`;
  }
  const rows = amounts.products
    .map(
      (p) =>
        `<tr><td>${e(p.description)}</td><td class="r">${p.quantity} × $${money(p.unitCents)}</td><td class="r">$${money(p.totalCents)} <span class="mxn">MXN</span></td></tr>`,
    )
    .join("");
  const other = client.otherProduct
    ? `<tr><td colspan="2">Otro: ${e(client.otherProduct)}</td><td class="r">Por cotizar</td></tr>`
    : "";
  if (!rows && !other) {
    return `<span class="lab">Productos físicos · costo adicional</span><span class="fixed">Ninguno por ahora. Pueden contratarse después (cláusula 9).</span>`;
  }
  const total = rows
    ? `<tr class="total"><td colspan="2">Total de productos</td><td class="r">$${money(amounts.productsCents)} <span class="mxn">MXN</span></td></tr>`
    : "";
  return `<span class="lab">Productos físicos · costo adicional</span><table class="items">${rows}${other}${total}</table>${note}`;
}

export function renderContractHtml(view: ContractView): string {
  const { terms: t, client: c, amounts: a } = view;
  const p = t.provider;
  const coverage = coverageHtml(t.coverage);

  const evidence =
    view.providerSignedAt || view.clientSignedAt
      ? `<section class="evidence">
  <p><strong>Firma electrónica</strong> · Contrato versión ${view.version} · ID ${e(view.contractId)}</p>
  ${view.providerSignedAt ? `<p>El Prestador firmó el ${e(longDateTime(view.providerSignedAt))}.</p>` : ""}
  ${view.clientSignedAt ? `<p>El Cliente firmó el ${e(longDateTime(view.clientSignedAt))}${view.clientIp ? ` desde la dirección IP ${e(view.clientIp)}` : ""}, después de revisar el contrato completo y el resumen de sus datos.</p>` : ""}
</section>`
      : "";

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contrato de Prestación de Servicios Fotográficos y de Video · ${e(p.name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Montserrat:wght@500;600&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
<main class="contrato">

<header class="brand">
  <img src="${CONTRACT_LOGO_DATA_URL}" alt="${e(p.name)}">
  <div class="op">Puebla &nbsp;·&nbsp; Huauchinango &nbsp;·&nbsp; Necaxa &nbsp;·&nbsp; Xicotepec</div>
</header>
<h1>Contrato de Prestación de Servicios<br>Fotográficos y de Video</h1>
<div class="rule"></div>

<p>Contrato de prestación de servicios profesionales que celebran, por una parte, <strong>${e(p.name)}</strong>, a quien en lo sucesivo se denominará <strong>“el Prestador”</strong>, y por la otra la persona cuyos datos se indican a continuación, a quien se denominará <strong>“el Cliente”</strong>; ambos, en conjunto, <strong>“las Partes”</strong>. El contrato se sujeta a las declaraciones y cláusulas siguientes.</p>

<h2><span class="n">I</span>Datos generales</h2>
<table class="data">
  <tr>
    <td style="width:50%"><span class="lab">Prestador</span><span class="fixed">${e(p.name)}</span></td>
    <td style="width:50%"><span class="lab">Representante</span><span class="fixed">${e(p.representative)}</span></td>
  </tr>
  <tr>
    <td><span class="lab">Teléfono / WhatsApp</span><span class="fixed">${e(p.phone)}</span></td>
    <td><span class="lab">Correo electrónico</span><span class="fixed">${e(view.providerEmail)}</span></td>
  </tr>
</table>
<div style="height:6pt"></div>
<table class="data">
  <tr><td colspan="2"><span class="lab">Nombre completo del Cliente</span>${field(c?.fullName)}</td></tr>
  <tr>
    <td style="width:50%"><span class="lab">Teléfono / WhatsApp</span>${field(c?.phone)}</td>
    <td style="width:50%"><span class="lab">Correo electrónico</span>${field(c?.email)}</td>
  </tr>
  <tr>
    <td><span class="lab">Tipo de evento</span>${field(c?.eventType)}</td>
    <td><span class="lab">Fecha del evento</span>${field(c ? longDate(c.eventDate) : "")}</td>
  </tr>
  <tr><td colspan="2"><span class="lab">Sede / dirección del evento</span>${field(c?.venue)}</td></tr>
  <tr><td colspan="2"><span class="lab">Plan contratado</span><span class="fixed">${e(a.coverageName)}</span></td></tr>
</table>

<table class="money">
  <tr>
    <td><span class="lab">Precio del servicio</span>$ ${inlineField(money(a.serviceCents))} <span class="mxn">MXN</span></td>
    <td><span class="lab">Anticipo ${a.depositPercent} %</span>$ ${inlineField(money(a.depositCents))} <span class="mxn">MXN</span></td>
    <td><span class="lab">Saldo ${a.balancePercent} %</span>$ ${inlineField(money(a.balanceCents))} <span class="mxn">MXN</span></td>
  </tr>
</table>

<table class="data">
  <tr>
    <td class="opts" colspan="2"><span class="lab">Versión extendida / misa · sin costo</span>
      <span class="o">${check(c?.extendedVersion === true)}Sí</span>
      <span class="o">${check(c !== null && !c.extendedVersion)}No</span>
    </td>
  </tr>
  <tr>
    <td class="opts" colspan="2" style="vertical-align:top">${productsBlock(view)}</td>
  </tr>
  ${
    a.travelCents !== null
      ? `<tr><td colspan="2"><span class="lab">Viáticos fuera de zona · cobro aparte</span><span class="fixed">$${money(a.travelCents)} MXN${t.travelNote ? ` · ${e(t.travelNote)}` : ""}</span></td></tr>`
      : ""
  }
</table>

<h2><span class="n">II</span>Declaraciones</h2>
<div class="cl"><h3><span class="n">A.</span>Declara el Prestador</h3>
<ol>
<li data-n="A.1">Que está representado en este acto por ${e(p.representative)}, que se dedica profesionalmente a la fotografía y videografía de eventos y sesiones, y que opera bajo el nombre comercial <strong>${e(p.name)}</strong> en Puebla, Huauchinango, Necaxa, Xicotepec y sus alrededores.</li>
<li data-n="A.2">Que cuenta con el equipo, la experiencia y el personal necesarios para prestar los servicios objeto de este contrato. La cobertura la realizan <strong>${e(p.videoLead)}</strong>, a cargo del video, y <strong>${e(p.photoLead)}</strong>, a cargo de la fotografía, con dos cámaras y dron.</li>
</ol></div>
<div class="cl"><h3><span class="n">B.</span>Declara el Cliente</h3>
<ol>
<li data-n="B.1">Que es mayor de edad y tiene capacidad legal para obligarse.</li>
<li data-n="B.2">Que conoce el alcance del servicio y las condiciones de este documento, y que los datos proporcionados son verdaderos.</li>
</ol></div>
<div class="cl"><h3><span class="n">C.</span>Declaran las Partes</h3>
<p>Que celebran este contrato por su libre voluntad, sin que medie error, dolo, mala fe ni ningún otro vicio del consentimiento.</p></div>

<h2><span class="n">III</span>Cláusulas</h2>

<div class="cl"><h3><span class="n">01</span>Objeto</h3>
<p>El Prestador se obliga a prestar al Cliente los servicios profesionales de fotografía y video para el evento descrito en los Datos Generales, incluidos la sesión pre evento y el uso de dron en los términos de este contrato. El Cliente se obliga a pagar la contraprestación pactada.</p></div>

<div class="cl"><h3><span class="n">02</span>Cobertura del evento</h3>
<ol>
<li data-n="2.1">${coverage} Concluye la noche del evento, cuando este termine o cuando, a criterio profesional del Prestador, ya no exista material relevante por registrar.</li>
<li data-n="2.2">El evento se cubre con <strong>dos personas</strong>, una para fotografía y otra para video, con <strong>dos cámaras y dron</strong>.</li>
<li data-n="2.3">El Cliente compartirá el itinerario, las direcciones y los horarios del evento a más tardar <strong>${t.itineraryDaysBefore} días naturales</strong> antes de la fecha. Los retrasos atribuibles al Cliente, al recinto o a otros proveedores no generan reembolso.</li>
</ol></div>

<div class="cl"><h3><span class="n">03</span>Sesión pre evento</h3>
<ol>
<li data-n="3.1">La sesión pre evento <strong>está incluida sin costo adicional</strong> y es <strong>opcional</strong>. Si el Cliente decide no realizarla, <strong>el precio del servicio no se reduce</strong>. De realizarse, será en la fecha y el lugar que las Partes acuerden.</li>
<li data-n="3.2">El Prestador asiste a fotografiar y edita el material, y entrega <strong>de ${t.sessionPhotosMin} a ${t.sessionPhotosMax} fotografías editadas</strong>.</li>
<li data-n="3.3">El Prestador <strong>no cubre</strong> el pago ni la renta del lugar, vestuario, utilería, decoración u otro material de la sesión; esos costos corren a cargo del Cliente.</li>
</ol></div>

<div class="cl"><h3><span class="n">04</span>Entregables digitales</h3>
<ol>
<li data-n="4.1"><strong>Fotografía:</strong> de <strong>${t.photosMin} a ${t.photosMax} fotografías editadas</strong> en alta resolución, con corrección de color, exposición y encuadre. La cantidad final depende de la duración del evento y de los momentos registrados. Los archivos RAW y las tomas descartadas no forman parte de la entrega.</li>
<li data-n="4.2"><strong>Video:</strong> un <strong>video resumen de ${t.videoMinutesMin} minutos o más</strong>, editado y musicalizado.</li>
<li data-n="4.3"><strong>Música:</strong> el Cliente puede sugerir la música del video. Si no lo hace, se usará como fondo la canción del vals del evento.</li>
<li data-n="4.4"><strong>Versión extendida y cobertura completa de la ceremonia (misa):</strong> son opcionales y <strong>sin costo adicional</strong>; se entregan si así se marca en los Datos Generales. Este material lleva una <strong>edición mínima</strong>, y el Cliente acepta que <strong>puede presentar saltos o cortes bruscos</strong>, ya que el evento no se graba de corrido en su totalidad, sino por momentos.</li>
<li data-n="4.5">Los entregables se enviarán mediante enlace de descarga en la nube en un plazo de <strong>${e(t.deliveryTime)}</strong> posteriores al evento. Este plazo podrá extenderse por imprevistos o por carga de trabajo; en ese caso, el Prestador lo informará al Cliente con anticipación.</li>
</ol></div>

<div class="cl"><h3><span class="n">05</span>Cambios en los resultados</h3>
<ol>
<li data-n="5.1">El Cliente podrá solicitar <strong>hasta ${t.changesMax} cambios</strong> sobre las fotografías y videos entregados, por escrito vía WhatsApp o correo electrónico, dentro de las <strong>${e(t.changesPeriod)}</strong> siguientes a la entrega de los resultados.</li>
<li data-n="5.2">Se consideran cambios los ajustes de color, encuadre, textos, orden de escenas y <strong>el cambio de música del video</strong>. Cada solicitud cuenta como uno de los cambios disponibles.</li>
<li data-n="5.3">Una vez agotados los cambios disponibles, o fuera del plazo señalado, los cambios <strong>tienen costo adicional</strong>, que el Prestador cotizará antes de realizarlos. Si no hay solicitudes dentro del plazo, los resultados se tendrán por aceptados.</li>
</ol></div>

<div class="cl"><h3><span class="n">06</span>Precio y forma de pago</h3>
<ol>
<li data-n="6.1">El precio total del servicio es de <strong>$${money(a.serviceCents)} MXN (${e(moneyInWords(a.serviceCents))})</strong> y se cubrirá en dos exhibiciones: un anticipo de <strong>$${money(a.depositCents)} MXN</strong> (${a.depositPercent} %) y un saldo de <strong>$${money(a.balanceCents)} MXN</strong> (${a.balancePercent} %). Los productos físicos (cláusula 9) y los viáticos fuera de zona, en su caso, se cobran por separado y no forman parte del anticipo ni del saldo.</li>
<li data-n="6.2"><strong>Anticipo:</strong> no reembolsable, sirve para apartar la fecha. Deberá cubrirse a más tardar <strong>${t.depositDaysBefore} días naturales antes de la fecha del evento</strong> o antes de la entrega de los resultados de la sesión pre evento, si se realiza, lo que ocurra primero. La fecha se considera apartada únicamente a partir de la recepción del anticipo.</li>
<li data-n="6.3"><strong>Saldo:</strong> se cubrirá al finalizar la cobertura del evento o, a más tardar, antes de la liberación de los entregables finales sin restricciones. Mientras exista saldo pendiente, el Prestador podrá compartir avances con marca de agua o en baja resolución.</li>
<li data-n="6.4">Los pagos podrán realizarse en efectivo o por transferencia bancaria, y se acreditarán con el comprobante correspondiente.</li>
</ol></div>

<div class="cl"><h3><span class="n">07</span>Cancelación y cambio de fecha</h3>
<ol>
<li data-n="7.1">El anticipo no es reembolsable porque, al recibirlo, el Prestador bloquea la fecha y rechaza otros compromisos. Si el Cliente cancela, el Prestador conservará el anticipo y no se cobrará el saldo.</li>
<li data-n="7.2">El Cliente podrá solicitar <strong>un cambio de fecha</strong> con al menos 30 (treinta) días naturales de aviso, sujeto a disponibilidad. En ese caso el anticipo se aplicará a la nueva fecha, siempre que esta quede dentro de los 12 (doce) meses siguientes a la fecha original.</li>
<li data-n="7.3">Si el Prestador no puede cumplir por causa imputable a él, devolverá íntegramente las cantidades recibidas. Si la causa es grave y ajena a su voluntad (enfermedad o accidente), ofrecerá un fotógrafo o videógrafo sustituto de calidad equivalente, que el Cliente podrá aceptar o rechazar; si lo rechaza, se le devolverá íntegramente lo pagado.</li>
</ol></div>

<div class="cl"><h3><span class="n">08</span>Gastos de locación, terceros y viáticos</h3>
<ol>
<li data-n="8.1">El precio <strong>no incluye</strong> rentas, cuotas de acceso, permisos ni cualquier costo que cobren terceros por fotografiar o grabar en sus instalaciones (por ejemplo, lugares como “El Mi Ranchito”, haciendas, parques o presas). Dichos costos corren a cargo del Cliente y se pagan directamente al tercero.</li>
<li data-n="8.2">La zona base de operación comprende Puebla, Huauchinango, Necaxa, Xicotepec y sus alrededores. Los servicios fuera de esa zona generan viáticos (traslado, combustible, casetas y, cuando aplique, hospedaje y alimentos), a cargo del Cliente y cotizados por escrito antes del evento.</li>
</ol></div>

<div class="cl"><h3><span class="n">09</span>Productos físicos (fotolibro y cuadros)</h3>
<ol>
<li data-n="9.1">Los fotolibros, cuadros e impresiones son <strong>opcionales</strong> y tienen <strong>costo adicional e independiente</strong> del precio del servicio. Los elegidos se indican en los Datos Generales con su precio; también pueden contratarse después del evento.</li>
<li data-n="9.2">Antes de cualquier pedido, el Prestador comparte una <strong>propuesta de diseño</strong>. Al aprobarla, el Cliente paga el <strong>100 % del producto</strong>; el Prestador <strong>no realiza ningún pedido al proveedor</strong> sin ese pago completo.</li>
<li data-n="9.3">La entrega estimada es de <strong>${e(t.productDelivery)}</strong> a partir de la entrega de los resultados digitales. Los tiempos del laboratorio de impresión pueden variar; el Prestador informará oportunamente cualquier retraso.</li>${
  t.shippingCents !== null
    ? `
<li data-n="9.4">Los productos físicos tienen un <strong>costo de envío de $${shortMoney(t.shippingCents)} MXN por pedido</strong>, que se suma al total de productos y se paga junto con ellos.</li>`
    : ""
}
</ol></div>

<div class="cl"><h3><span class="n">10</span>Almacenamiento en la nube</h3>
<ol>
<li data-n="10.1">Los entregables se alojan en la plataforma en la nube del Prestador (como referencia, entre ${e(t.cloud.gbReference)} GB por evento). El servicio incluye <strong>${t.cloud.monthsIncluded} ${t.cloud.monthsIncluded === 1 ? "mes" : "meses"} sin costo adicional</strong>, contados desde la entrega del enlace.</li>
<li data-n="10.2">El Cliente podrá ampliar el plazo mediante pago anticipado en la plataforma del Prestador:</li>
</ol>
<table class="money cloud"><tr>
  <td>${e(t.cloud.ext1Period)} adicionales &nbsp; <span class="price">$${shortMoney(t.cloud.ext1PriceCents)} MXN</span></td>
  <td>${e(t.cloud.ext2Period)} adicional &nbsp; <span class="price">$${shortMoney(t.cloud.ext2PriceCents)} MXN</span></td>
</tr></table>
<ol>
<li data-n="10.3">Antes de que venza el plazo, el Prestador enviará un <strong>correo electrónico</strong> al Cliente para avisarle de la fecha de vencimiento.</li>
<li data-n="10.4">Al vencer el plazo sin renovación, el Cliente <strong>dejará de tener acceso</strong> al material y este se <strong>eliminará de la plataforma dentro de los ${t.cloud.graceDays} días naturales siguientes</strong>. Durante ese lapso el material no estará disponible, pero el Cliente aún podrá pagar una extensión para recuperar el acceso. Transcurrido ese lapso, la eliminación es definitiva y sin responsabilidad para el Prestador.</li>
<li data-n="10.5">Es responsabilidad del Cliente descargar sus archivos y conservar respaldos propios, de preferencia en al menos dos dispositivos distintos.</li>
</ol></div>

<div class="cl"><h3><span class="n">11</span>Cuidado del equipo</h3>
<ol>
<li data-n="11.1">El Cliente responde por los daños que sufran cámaras, lentes, iluminación, estabilizadores, drones y accesorios del Prestador cuando sean provocados por invitados, personal del evento, proveedores contratados por el Cliente o condiciones del evento (por ejemplo, derrames, empujones, pirotecnia o chispas), <strong>incluidos los daños a sensores causados por láseres de sonido o iluminación</strong>.</li>
<li data-n="11.2">En tal caso, el Cliente cubrirá el costo de reparación o, si el equipo no es reparable, el de reposición por uno equivalente, acreditado con cotización o dictamen de un servicio técnico, dentro de los 30 (treinta) días naturales siguientes. No se incluyen los daños causados por negligencia del propio Prestador ni el desgaste normal del equipo.</li>
<li data-n="11.3">El Cliente informará con anticipación si habrá láseres, pirotecnia, chispas frías o humo denso. El Prestador podrá retirarse temporalmente de una zona que represente riesgo para el equipo o el personal, sin que ello constituya incumplimiento.</li>
</ol></div>

<div class="cl"><h3><span class="n">12</span>Respaldo y limitación de responsabilidad</h3>
<ol>
<li data-n="12.1">El Prestador utilizará prácticas profesionales de respaldo, como doble tarjeta cuando el equipo lo permita y copias del material después del evento.</li>
<li data-n="12.2">Si, pese a esa diligencia, se pierde material por causas ajenas al Prestador (falla o corrupción de tarjetas, robo o accidente), su responsabilidad se limitará al reembolso proporcional de la parte del servicio no entregada, sin exceder lo efectivamente pagado.</li>
<li data-n="12.3">El Prestador no responde por momentos no registrados a causa de restricciones del recinto o del oficiante, retrasos, obstrucción de invitados, falta de luz o cambios en el itinerario.</li>
<li data-n="12.4">Ninguna de las Partes será responsable por incumplimientos derivados de caso fortuito o fuerza mayor, en los términos de la legislación civil aplicable.</li>
</ol></div>

<div class="cl"><h3><span class="n">13</span>Clima y uso de dron</h3>
<ol>
<li data-n="13.1">La lluvia, el viento o la neblina, frecuentes en la región, pueden limitar las tomas en exteriores. El Prestador adaptará la cobertura a espacios cubiertos; ello no genera reembolso.</li>
<li data-n="13.2">El uso de dron <strong>está incluido sin costo adicional</strong> y está sujeto a las condiciones climáticas, a la autorización del recinto, a las restricciones de espacio aéreo y a la regulación de la Agencia Federal de Aviación Civil (AFAC). El Prestador decide en todo momento si es seguro volar; no hacerlo por esas razones no constituye incumplimiento.</li>
</ol></div>

<div class="cl"><h3><span class="n">14</span>Uso del material por el Prestador</h3>
<ol>
<li data-n="14.1">El Prestador <strong>pedirá permiso al Cliente</strong> antes de usar cualquier parte del material fotografiado o grabado, y le mostrará qué material específico usará y cómo lo usará.</li>
<li data-n="14.2">Ese material se usará <strong>únicamente para fines de publicidad de ${e(p.name)}</strong>. No se venderá a terceros ni se destinará a ningún otro uso comercial externo.</li>
<li data-n="14.3">El Cliente es libre de negarse, sin que ello afecte el servicio ni su precio.</li>
<li data-n="14.4">Si el tiempo lo permite, el Prestador podrá grabar contenido tipo POV o del proceso de trabajo, <strong>siempre que no comprometa la cobertura</strong> del evento. Ese contenido también está sujeto a la autorización del Cliente prevista en esta cláusula.</li>
</ol></div>

<div class="cl"><h3><span class="n">15</span>Datos personales</h3>
<p>El Prestador tratará los datos personales del Cliente únicamente para ejecutar este contrato, conforme a la legislación aplicable en materia de protección de datos personales en posesión de particulares, y no los usará con otro fin sin consentimiento del Cliente.</p></div>

<div class="cl"><h3><span class="n">16</span>Comunicaciones y modificaciones</h3>
<p>Los avisos entre las Partes se harán por escrito, vía WhatsApp o correo electrónico, a los datos señalados en los Datos Generales. Cualquier modificación a este contrato deberá constar por escrito y ser aceptada por ambas Partes. Si alguna cláusula resultara inválida, las demás conservarán su validez.</p></div>

<div class="cl"><h3><span class="n">17</span>Legislación aplicable y jurisdicción</h3>
<p>Este contrato se rige por la legislación civil del Estado de Puebla y por la legislación federal aplicable, sin perjuicio de los derechos que la Ley Federal de Protección al Consumidor reconoce al Cliente. Para su interpretación y cumplimiento, las Partes se someten a los tribunales competentes del Distrito Judicial de Huauchinango, Puebla, y renuncian a cualquier otro fuero que pudiera corresponderles por razón de su domicilio presente o futuro.</p></div>

<section class="close">
<p style="text-align:left">Leído el presente contrato y enteradas las Partes de su contenido y alcance legal, lo firman en ${inlineField(t.place, "min-width:4.2cm")}, Puebla, el ${inlineField(longDate(t.contractDate), "min-width:4.2cm")}.</p>
<table class="sig"><tr>
  <td>
    <div class="sigbox">${view.clientSignature ? `<img src="${e(view.clientSignature)}" alt="Firma del Cliente">` : ""}</div>
    <div class="line"></div>
    <div class="who">El Cliente</div>
    <div class="nm">${e(c?.fullName ?? "")}</div>
    <div class="cap">Nombre y firma</div>
  </td>
  <td>
    <div class="sigbox">${view.providerSignature ? `<img src="${e(view.providerSignature)}" alt="Firma del Prestador">` : ""}</div>
    <div class="line"></div>
    <div class="who">El Prestador · ${e(p.name)}</div>
    <div class="nm">${e(p.representative)}</div>
    <div class="cap">Nombre y firma</div>
  </td>
</tr></table>
</section>
${evidence}
</main>
</body>
</html>`;
}

/** Chrome ignores @page margin boxes, so the running header/footer go here. */
export const PDF_HEADER = `<div style="width:100%;font-family:Helvetica,Arial,sans-serif;font-size:6.4pt;letter-spacing:.2em;text-transform:uppercase;color:#6b6b6b;padding:0 2.3cm;">Veinticuatro Studio &nbsp;·&nbsp; Contrato de prestación de servicios fotográficos y de video</div>`;
export const PDF_FOOTER = `<div style="width:100%;font-family:Helvetica,Arial,sans-serif;font-size:6.8pt;letter-spacing:.22em;text-transform:uppercase;color:#6b6b6b;padding:0 2.3cm;display:flex;justify-content:space-between;"><span>Veinticuatro Studio</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
