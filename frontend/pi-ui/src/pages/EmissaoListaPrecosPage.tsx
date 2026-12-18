import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { Download, Trash2, Printer, FileSpreadsheet, History, RefreshCw } from "lucide-react";
import PageHeader from "../components/PageHeader";
import type { Modulo, Configuracao, Categoria, Marca, Fornecedor, Tecido, Frete, ListaEmitida } from "../api/types";
import { getModuleFilters, listModulos, exportPriceListExcel, getModulo } from "../api/modulos";
import { createListaEmitida, listListasEmitidas, deleteListaEmitida } from "../api/listasEmitidas";
import { API_BASE } from "../api/api";
import { getLatestConfigsAll } from "../api/configuracoes";
import { listFretes } from "../api/fretes";
import { getTotalFrete } from "../api/configuracoesFreteItem";
import { getCotacaoUSD } from "../api/pis";
import { listFornecedores } from "../api/fornecedores";
import { listCategorias } from "../api/categorias";
import { listMarcas } from "../api/marcas";
import { listTecidos } from "../api/tecidos";
import { SearchableSelect } from "../components/SearchableSelect";
import { calculateCotacaoRisco, calculateEXW, calculateFreteRateio } from "../utils/calculations";
import { printPriceListReport } from "../utils/reports/printPriceListReport";
import "./ClientesPage.css";

const fmt = (n: number | undefined | null, decimals = 2) => (n ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const getImgUrl = (path?: string | null) => {
  if (!path) return "";
  if (path.startsWith("http") || path.startsWith("data:")) return path;
  
  // If it's a base64 string (from byte[] in DB), it won't have a file extension like .jpg/.png at the end
  // and will typically be quite long.
  const isLikelyBase64 = path.length > 50 && !/\.(jpg|jpeg|png|gif|webp|svg)$/i.test(path);

  if (isLikelyBase64) {
    return `data:image/png;base64,${path}`;
  }

  const baseUrl = API_BASE.replace(/\/+$/, "");
  const cleanPath = path.replace(/^\/+/, "");
  return `${baseUrl}/${cleanPath}`;
};

interface SelectedItem {
  tempId: string;
  modulo: Modulo;
}

export default function EmissaoListaPrecosPage() {
  const [items, setItems] = useState<Modulo[]>([]); // Results from search
  const [totalModules, setTotalModules] = useState<number>(0);
  const [selectedItems, setSelectedItems] = useState<SelectedItem[]>([]); // Selection for the list
  
  // Filters
  const [filterFornecedor, setFilterFornecedor] = useState("");
  const [filterCategoria, setFilterCategoria] = useState("");
  const [filterMarca, setFilterMarca] = useState("");
  const [filterTecido, setFilterTecido] = useState("");
  const [search, setSearch] = useState("");

  // Data
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [allFornecedores, setAllFornecedores] = useState<Fornecedor[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [allCategorias, setAllCategorias] = useState<Categoria[]>([]);
  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [allMarcas, setAllMarcas] = useState<Marca[]>([]);
  const [tecidos, setTecidos] = useState<Tecido[]>([]);
  const [allTecidos, setAllTecidos] = useState<Tecido[]>([]);
  const [fretes, setFretes] = useState<Frete[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<number | null, Configuracao>>(new Map());
  const [cotacao, setCotacao] = useState<number | "">("");
  const [actualDollar, setActualDollar] = useState<number>(0);
  const isCotacaoEditedRef = useRef(false);
  const [fetchingDollar, setFetchingDollar] = useState(false);

  const loadDollarRate = useCallback(async () => {
    try {
      setFetchingDollar(true);
      const usd = await getCotacaoUSD();
      const dollar = usd ? Number(usd.toFixed(2)) : 0;
      setActualDollar(dollar);

      const fid = filterFornecedor ? Number(filterFornecedor) : null;
      const config = configsMap.get(fid) || configsMap.get(null);
      const supplier = allFornecedores.find(f => f.id === fid);
      
      if (config) {
        const riskVal = calculateCotacaoRisco(supplier?.nome, dollar, config.valorReducaoDolar);
        setCotacao(riskVal);
      } else {
        setCotacao(dollar);
      }
    } catch (err) {
      console.error("Erro ao carregar cotação", err);
      alert("Erro ao carregar a cotação atual do dólar.");
    } finally {
      setFetchingDollar(false);
    }
  }, [filterFornecedor, configsMap, allFornecedores]);

  // Freight & Price Settings
  const [selectedFreteId, setSelectedFreteId] = useState("");
  const [totalFreteBRL, setTotalFreteBRL] = useState<number>(0);
  const [tipoRateio, setTipoRateio] = useState<"IGUAL" | "M3">("IGUAL");
  const [currency, setCurrency] = useState<"BRL" | "EXW">("EXW");
  const [validityDays, setValidityDays] = useState(30);
  const [percentualAcrescimo, setPercentualAcrescimo] = useState<number | "">("");

  const [loading, setLoading] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  const modulesReqIdRef = useRef(0);
  const filtersReqIdRef = useRef(0);
  const activeFiltersRef = useRef({ filterFornecedor: "", filterCategoria: "", filterMarca: "", filterTecido: "" });
  activeFiltersRef.current = { filterFornecedor, filterCategoria, filterMarca, filterTecido };

  const [nomeReferencia, setNomeReferencia] = useState("");
  const [history, setHistory] = useState<ListaEmitida[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Maps
  const fornMap = useMemo(() => new Map(allFornecedores.map(f => [f.id, f.nome])), [allFornecedores]);
  const catMap = useMemo(() => new Map(allCategorias.map(c => [c.id, c.nome])), [allCategorias]);
  const marcaMap = useMemo(() => new Map(allMarcas.map(m => [m.id, m])), [allMarcas]);
  const tecidoMap = useMemo(() => new Map(allTecidos.map(t => [t.id, t.nome])), [allTecidos]);

  // Load initial data
  useEffect(() => {
    listFretes().then(setFretes).catch(console.error);

    Promise.all([
      getLatestConfigsAll(),
      listFornecedores(),
      listCategorias(),
      listMarcas(),
      listTecidos()
    ]).then(([configs, f, c, m, t]) => {
      const map = new Map<number | null, Configuracao>();
      configs.forEach(conf => { if (conf) map.set(conf.idFornecedor ?? null, conf); });
      setConfigsMap(map);

      const activeMarcas = m.filter(brand => brand.flAtivo !== false).sort((a, b) => a.nome.localeCompare(b.nome));
      setAllFornecedores(f);
      setAllCategorias(c);
      setAllMarcas(m);
      setAllTecidos(t);

      // Só preenche os combos com a lista geral se nenhum filtro já tiver sido selecionado
      const cur = activeFiltersRef.current;
      if (!cur.filterFornecedor && !cur.filterCategoria && !cur.filterMarca && !cur.filterTecido) {
        setFornecedores(f);
        setCategorias(c);
        setMarcas(activeMarcas);
        setTecidos(t);
      }
    }).catch(console.error)
      .finally(() => setInitialLoading(false));
  }, []);

  const handleFornecedorFilterChange = (val: string) => {
    setFilterFornecedor(val);
    if (actualDollar > 0 && configsMap.size > 0) {
      const fid = val ? Number(val) : null;
      const config = configsMap.get(fid) || configsMap.get(null);
      const supplier = allFornecedores.find(f => f.id === fid);
      if (config) {
        const riskVal = calculateCotacaoRisco(supplier?.nome, actualDollar, config.valorReducaoDolar);
        isCotacaoEditedRef.current = true;
        setCotacao(riskVal);
      }
    }
  };

  const loadHistory = useCallback(async () => {
    try {
      setHistoryLoading(true);
      const data = await listListasEmitidas();
      setHistory(data);
    } catch (e) {
      console.error("Erro ao carregar historico", e);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Load dynamic filters (apenas quando há algum filtro ativo, evitando consultas extras no Supabase e race conditions)
  useEffect(() => {
    const hasFilter = Boolean(filterFornecedor || filterCategoria || filterMarca || filterTecido);

    if (!hasFilter) {
      if (allFornecedores.length > 0) setFornecedores(allFornecedores);
      if (allCategorias.length > 0) setCategorias(allCategorias);
      if (allMarcas.length > 0) {
        setMarcas(allMarcas.filter(m => m.flAtivo !== false).sort((a, b) => a.nome.localeCompare(b.nome)));
      }
      if (allTecidos.length > 0) setTecidos(allTecidos);
      return;
    }

    const controller = new AbortController();
    const reqId = ++filtersReqIdRef.current;

    (async () => {
      try {
        const res = await getModuleFilters(
          filterFornecedor ? Number(filterFornecedor) : undefined,
          filterCategoria ? Number(filterCategoria) : undefined,
          filterMarca ? Number(filterMarca) : undefined,
          filterTecido ? Number(filterTecido) : undefined,
          false,
          controller.signal
        );
        if (reqId !== filtersReqIdRef.current) return;
        setFornecedores(res.fornecedores);
        setCategorias(res.categorias);
        setMarcas(res.marcas);
        setTecidos(res.tecidos);
      } catch (e: any) {
        if (e?.name !== "AbortError") console.error(e);
      }
    })();

    return () => controller.abort();
  }, [filterFornecedor, filterCategoria, filterMarca, filterTecido, allFornecedores, allCategorias, allMarcas, allTecidos]);

  // Load modules based on filters (com AbortController + controle de sequência para nunca sobrescrever busca atual,
  // e pageSize reduzido quando sem filtro para economizar Egress no Supabase)
  useEffect(() => {
    const controller = new AbortController();
    const reqId = ++modulesReqIdRef.current;
    const hasAnyFilterOrSearch = Boolean(
      search.trim() || filterFornecedor || filterCategoria || filterMarca || filterTecido
    );
    const effectivePageSize = hasAnyFilterOrSearch ? 5000 : 50;

    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        const res = await listModulos(
          search.trim(),
          1,
          effectivePageSize,
          filterFornecedor ? Number(filterFornecedor) : undefined,
          filterCategoria ? Number(filterCategoria) : undefined,
          filterMarca ? Number(filterMarca) : undefined,
          filterTecido ? Number(filterTecido) : undefined,
          'ativos',
          controller.signal
        );
        if (reqId !== modulesReqIdRef.current) return;
        setItems(res.items);
        setTotalModules(res.total);
      } catch (e: any) {
        if (e?.name !== "AbortError") console.error(e);
      } finally {
        if (reqId === modulesReqIdRef.current) {
          setLoading(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, filterFornecedor, filterCategoria, filterMarca, filterTecido]);

  // Handle Freight Selection
  useEffect(() => {
    if (selectedFreteId) {
      getTotalFrete(Number(selectedFreteId), filterFornecedor ? Number(filterFornecedor) : undefined)
        .then(setTotalFreteBRL)
        .catch(console.error);
    }
  }, [selectedFreteId, filterFornecedor]);

  // Add to selection
  const addToSelection = (mod: Modulo) => {
    setSelectedItems(prev => [...prev, {
      tempId: Math.random().toString(36).substr(2, 9),
      modulo: mod
    }]);
  };

  const addAllToSelection = () => {
    if (items.length === 0) return;
    
    setSelectedItems(prev => {
      const currentIds = new Set(prev.map(si => si.modulo.id));
      const newItems = items
        .filter(mod => !currentIds.has(mod.id))
        .map(mod => ({
          tempId: Math.random().toString(36).substr(2, 9),
          modulo: mod
        }));
      
      if (newItems.length === 0) {
        alert("Todos os itens listados já estão na seleção!");
        return prev;
      }
      
      return [...prev, ...newItems];
    });
  };

  const removeFromSelection = (tempId: string) => {
    setSelectedItems(prev => prev.filter(i => i.tempId !== tempId));
  };

  const clearSelection = () => {
    if (confirm("Limpar toda a lista?")) setSelectedItems([]);
  };

  // Recalculate Apportionment on the fly
  const itemsWithCalculations = useMemo(() => {
    const totalM3 = selectedItems.reduce((sum, i) => sum + (i.modulo.m3 || 0), 0);
    
    return selectedItems.map(item => {
      const mod = item.modulo;
      const c = configsMap.get(mod.idFornecedor) || configsMap.get(null);
      
      const riskVal = cotacao || 1;
      const freightUSD = calculateFreteRateio(totalFreteBRL / (riskVal || 1), totalM3, mod.m3, selectedItems.length, 1, tipoRateio);
      const freightDisp = currency === "BRL" ? freightUSD * riskVal : freightUSD;

      return { 
        ...item, 
        freightUSD, 
        freightDisp,
        riskVal,
        config: c
      };
    });
  }, [selectedItems, totalFreteBRL, tipoRateio, cotacao, configsMap, currency]);

  // Handlers for Saving and Loading from History
  const handleSaveEmission = async () => {
    if (itemsWithCalculations.length === 0) return;
    if (cotacao === "" || cotacao === 0) {
      alert("Por favor, informe a Cotação de Risco antes de prosseguir.");
      return;
    }
    try {
      const emissionData = {
        percentualAcrescimo: typeof percentualAcrescimo === "number" ? percentualAcrescimo : 0,
        items: itemsWithCalculations.map(si => ({
          moduloId: si.modulo.id,
          valorFreteRateadoUSD: si.freightUSD
        }))
      };
      const itensJson = JSON.stringify(emissionData);
      const refName = nomeReferencia.trim() || `Lista de Preços ${new Date().toLocaleString("pt-BR")}`;
      await createListaEmitida({
        nomeReferencia: refName,
        moeda: currency,
        cotacao: Number(cotacao),
        valorFrete: totalFreteBRL,
        tipoRateio,
        validadeDias: validityDays,
        itensJson
      });
      loadHistory();
      setNomeReferencia(""); // Limpa após salvar com sucesso
    } catch (e) {
      console.error("Erro ao gravar emissão no histórico:", e);
    }
  };

  const handleLoadFromHistory = async (hist: ListaEmitida) => {
    try {
      setLoading(true);
      const parsed = JSON.parse(hist.itensJson);
      const parsedItems: Array<{ moduloId: number; valorFreteRateadoUSD: number }> = Array.isArray(parsed)
        ? parsed
        : (parsed.items || []);

      if (!Array.isArray(parsed) && parsed.percentualAcrescimo !== undefined) {
        setPercentualAcrescimo(parsed.percentualAcrescimo || "");
      } else {
        setPercentualAcrescimo("");
      }
      
      const loadedModules = await Promise.all(
        parsedItems.map(async (item) => {
          try {
            return await getModulo(item.moduloId);
          } catch (err) {
            console.error(`Erro ao carregar módulo ID ${item.moduloId}:`, err);
            return null;
          }
        })
      );
      
      const validModules = loadedModules.filter((m): m is Modulo => m !== null);
      
      if (validModules.length === 0) {
        alert("Nenhum módulo da lista histórica pôde ser carregado (talvez tenham sido deletados).");
        return;
      }
      
      const newSelected = validModules.map(mod => ({
        tempId: Math.random().toString(36).substr(2, 9),
        modulo: mod
      }));
      
      setSelectedItems(newSelected);
      setCurrency(hist.moeda as "BRL" | "EXW");
      isCotacaoEditedRef.current = true;
      setCotacao(hist.cotacao);
      setTotalFreteBRL(hist.valorFrete);
      setTipoRateio(hist.tipoRateio as "IGUAL" | "M3");
      setValidityDays(hist.validadeDias);
      if (hist.nomeReferencia) {
        setNomeReferencia(hist.nomeReferencia);
      }
    } catch (err) {
      console.error("Erro ao carregar lista do histórico:", err);
      alert("Erro ao carregar a lista do histórico.");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteHistory = async (id: number) => {
    if (!confirm("Tem certeza que deseja excluir esta lista do histórico?")) return;
    try {
      await deleteListaEmitida(id);
      loadHistory();
    } catch (err) {
      console.error("Erro ao deletar item do histórico:", err);
      alert("Erro ao deletar item do histórico.");
    }
  };

  // Handlers for Print/Excel
  const handlePrint = async () => {
    if (itemsWithCalculations.length === 0) return alert("Selecione itens primeiro.");
    if (cotacao === "" || cotacao === 0) {
      return alert("Por favor, informe a Cotação de Risco.");
    }
    
    printPriceListReport({
      modules: itemsWithCalculations.map(si => si.modulo),
      freightMap: new Map(itemsWithCalculations.map(si => [si.modulo.id, si.freightUSD])),
      currency,
      cotacao: Number(cotacao),
      configsMap,
      maps: {
        fornecedor: fornMap,
        categoria: catMap,
        marca: marcaMap,
        tecido: tecidoMap
      },
      validityDays,
      percentualAcrescimo: typeof percentualAcrescimo === "number" ? percentualAcrescimo : 0
    });

    await handleSaveEmission();
  };

  const handleExcel = async () => {
    if (itemsWithCalculations.length === 0) return alert("Selecione itens primeiro.");
    if (cotacao === "" || cotacao === 0) {
      return alert("Por favor, informe a Cotação de Risco.");
    }
    setExportLoading(true);
    try {
      const payload = {
        items: itemsWithCalculations.map(si => ({
          moduloId: si.modulo.id,
          valorFreteRateadoUSD: si.freightUSD
        })),
        currency,
        cotacao: Number(cotacao),
        validityDays,
        freightType: fretes.find(f => f.id === Number(selectedFreteId))?.nome || "EXW",
        percentualAcrescimo: typeof percentualAcrescimo === "number" ? percentualAcrescimo : 0
      };

      const blob = await exportPriceListExcel(payload);
      
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ListaPrecos_${currency}_${new Date().getTime()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);

      await handleSaveEmission();
    } catch (e) {
      alert("Erro ao exportar Excel");
      console.error(e);
    } finally {
      setExportLoading(false);
    }
  };

  const handleExcelColinha = async () => {
    if (itemsWithCalculations.length === 0) return alert("Selecione itens primeiro.");
    if (cotacao === "" || cotacao === 0) {
      return alert("Por favor, informe a Cotação de Risco.");
    }
    setExportLoading(true);
    try {
      const payload = {
        items: itemsWithCalculations.map(si => ({
          moduloId: si.modulo.id,
          valorFreteRateadoUSD: si.freightUSD
        })),
        currency,
        cotacao: Number(cotacao),
        validityDays,
        freightType: fretes.find(f => f.id === Number(selectedFreteId))?.nome || "EXW",
        isColinha: true,
        percentualAcrescimo: typeof percentualAcrescimo === "number" ? percentualAcrescimo : 0
      };

      const blob = await exportPriceListExcel(payload);
      
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ColinhaAbimad_${currency}_${new Date().getTime()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);

      await handleSaveEmission();
    } catch (e) {
      alert("Erro ao exportar Excel da Colinha");
      console.error(e);
    } finally {
      setExportLoading(false);
    }
  };

  // Helper for grid display
  const calcPriceWithFreight = useCallback((mod: Modulo, valorTecido: number, freightUSD: number) => {
    const c = configsMap.get(mod.idFornecedor) || configsMap.get(null);
    if (!c) return 0;
    
    const riskVal = cotacao || 1;
    
    const exw = calculateEXW(valorTecido, riskVal, c.percentualComissao, c.percentualGordura);
    let unitUSD = exw + freightUSD;
    const pct = typeof percentualAcrescimo === "number" ? percentualAcrescimo : 0;
    if (pct !== 0) {
      unitUSD = unitUSD * (1 + pct / 100);
    }

    return currency === "BRL" ? unitUSD * riskVal : unitUSD;
  }, [configsMap, cotacao, currency, percentualAcrescimo]);

  return (
    <div className="list-container">
      <PageHeader title="Emissão de Lista de Preços" icon={<Download size={24} />} />

      {/* Selection Setup */}
      <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: 16, borderRadius: 8, marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ width: 220 }}>
           <label className="label">Frete Base (Rateio)</label>
           <SearchableSelect 
             value={selectedFreteId}
             onChange={setSelectedFreteId}
             options={[{ value: "", label: "Nenhum" }, ...fretes.map(f => ({ value: f.id, label: f.nome }))]}
             placeholder="Selecione o frete..."
           />
        </div>
        <div style={{ width: 120 }}>
           <label className="label">Valor BRL</label>
           <input className="cl-input" type="number" value={totalFreteBRL} onChange={e => setTotalFreteBRL(Number(e.target.value))} />
        </div>
        <div style={{ width: 140 }}>
           <label className="label">Tipo Rateio</label>
           <select className="cl-input" value={tipoRateio} onChange={e => setTipoRateio(e.target.value as "IGUAL" | "M3")}>
             <option value="IGUAL">Igualitário</option>
             <option value="M3">Por M³</option>
           </select>
        </div>
        <div style={{ width: 100 }}>
           <label className="label">Moeda</label>
           <select className="cl-input" value={currency} onChange={e => setCurrency(e.target.value as "BRL" | "EXW")}>
             <option value="EXW">USD (EXW)</option>
             <option value="BRL">BRL (R$)</option>
           </select>
        </div>
        <div style={{ width: 180 }}>
           <label className="label">Cotação de Risco</label>
           <div style={{ display: 'flex', gap: 6 }}>
             <input 
               className="cl-input" 
               type="number" 
               step="0.0001" 
               value={cotacao} 
               disabled={initialLoading}
               placeholder={initialLoading ? "Carregando..." : "Digite..."}
               onChange={e => {
                 isCotacaoEditedRef.current = true;
                 setCotacao(e.target.value === "" ? "" : Number(e.target.value));
               }} 
               style={{ flex: 1 }}
             />
             <button 
               className="btn btn-secondary" 
               type="button" 
               onClick={loadDollarRate} 
               disabled={fetchingDollar || initialLoading} 
               title="Carregar cotação atual"
               style={{ padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
             >
               {fetchingDollar ? (
                 <span className="spinner loading-spin" style={{ width: 14, height: 14, border: '2px solid rgba(255,255,255,0.2)', borderTop: '2px solid #3b82f6', borderRadius: '50%', display: 'inline-block' }}></span>
               ) : (
                 <RefreshCw size={14} />
               )}
             </button>
           </div>
        </div>
        <div style={{ width: 100 }}>
           <label className="label">% Acréscimo</label>
           <input 
             className="cl-input" 
             type="number" 
             step="0.01" 
             value={percentualAcrescimo} 
             placeholder="0"
             onChange={e => setPercentualAcrescimo(e.target.value === "" ? "" : Number(e.target.value))} 
             title="Percentual de acréscimo nos valores dos tecidos por módulo" 
           />
        </div>
        <div style={{ width: 90 }}>
           <label className="label">Validade</label>
           <input className="cl-input" type="number" value={validityDays} onChange={e => setValidityDays(Number(e.target.value))} title="Dias de validade" />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 150 }}>
           <label className="label">Nome da Referência (Opcional)</label>
           <input 
             className="cl-input" 
             type="text" 
             placeholder="Ex: Lista Affair - Sadima" 
             value={nomeReferencia} 
             onChange={e => setNomeReferencia(e.target.value)} 
             maxLength={150}
           />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" onClick={handlePrint}>
            <Printer size={18} /> Imprimir PDF
          </button>
          <button className="btn btn-secondary" onClick={handleExcel} disabled={exportLoading}>
            <FileSpreadsheet size={18} /> Exportar Excel
          </button>
          <button className="btn btn-secondary" onClick={handleExcelColinha} disabled={exportLoading} style={{ background: '#107c41', color: '#fff', border: '1px solid #107c41' }}>
            <FileSpreadsheet size={18} /> Excel Colinha
          </button>
          <button className="btn btn-danger" onClick={clearSelection} title="Limpar Lista">
            <Trash2 size={18} />
          </button>
        </div>
      </div>

      {/* Custom styles for modern glassmorphism sidebar, transitions and layout */}
      <style>{`
        @keyframes spin { 
          0% { transform: rotate(0deg); } 
          100% { transform: rotate(360deg); } 
        }
        .loading-spin { 
          animation: spin 1s linear infinite; 
        }
        .emissao-grid-layout {
          display: grid;
          grid-template-columns: 280px 1fr 1.2fr;
          gap: 20px;
        }
        @media (max-width: 1200px) {
          .emissao-grid-layout {
            grid-template-columns: 1fr;
          }
        }
        .history-item {
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.05);
          border-radius: 8px;
          padding: 12px;
          position: relative;
          transition: all 0.2s ease;
          cursor: pointer;
        }
        .history-item:hover {
          background: rgba(37, 99, 235, 0.08);
          border-color: rgba(37, 99, 235, 0.3);
          transform: translateY(-2px);
        }
        .history-delete-btn {
          position: absolute;
          top: 10px;
          right: 10px;
          background: none;
          border: none;
          color: #ef4444;
          cursor: pointer;
          opacity: 0.5;
          transition: opacity 0.2s, background-color 0.2s;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 4px;
          border-radius: 4px;
        }
        .history-delete-btn:hover {
          opacity: 1;
          background: rgba(239, 68, 68, 0.1);
        }
      `}</style>

      <div className="emissao-grid-layout">
        
        {/* Column 1: History Sidebar */}
        <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', height: 'fit-content' }}>
           <h4 style={{ margin: 0, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8, color: '#f1f5f9' }}>
             <History size={18} style={{ color: '#3b82f6' }} /> Histórico
           </h4>
           {historyLoading ? (
             <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Carregando...</div>
           ) : (
             <div style={{ overflowY: 'auto', maxHeight: '600px', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
               {history.map(hist => (
                 <div 
                   key={hist.id} 
                   className="history-item"
                   onClick={() => handleLoadFromHistory(hist)}
                   title="Clique para carregar na tela"
                 >
                   <div style={{ fontWeight: 600, color: '#e2e8f0', fontSize: '0.85rem', paddingRight: 24, wordBreak: 'break-word' }}>
                     {hist.nomeReferencia || "Sem Nome"}
                   </div>
                   <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 4 }}>
                     {new Date(hist.dataEmissao || "").toLocaleString("pt-BR", { dateStyle: 'short', timeStyle: 'short' })}
                   </div>
                   <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: '0.75rem' }}>
                     <span style={{ color: '#60a5fa', fontWeight: 600 }}>
                       {hist.moeda} ($ {fmt(hist.cotacao, 2)})
                     </span>
                     <span style={{ color: '#94a3b8' }}>
                       Frete: R$ {fmt(hist.valorFrete, 0)}
                     </span>
                   </div>
                   <button 
                     className="history-delete-btn"
                     onClick={(e) => {
                       e.stopPropagation();
                       if (hist.id) handleDeleteHistory(hist.id);
                     }}
                     title="Excluir do histórico"
                   >
                     <Trash2 size={14} />
                   </button>
                 </div>
               ))}
               {history.length === 0 && (
                 <div style={{ textAlign: 'center', padding: 20, color: '#64748b', fontSize: '0.85rem' }}>
                   Nenhum histórico.
                 </div>
               )}
             </div>
           )}
        </div>
        
        {/* Left: Search and Add */}
        <div className="card" style={{ padding: 16 }}>
           <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
             <h4 style={{ margin: 0 }}>1. Buscar Módulos</h4>
             <button className="btn btn-sm btn-primary" onClick={addAllToSelection} disabled={loading || items.length === 0}>
               Adicionar Todos
             </button>
           </div>
           <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1 }}>
                <SearchableSelect 
                  value={filterFornecedor}
                  onChange={handleFornecedorFilterChange}
                  options={[{ value: "", label: "Fornecedor (Todos)" }, ...fornecedores.map(f => ({ value: f.id, label: f.nome }))]}
                  placeholder="Fornecedor"
                />
              </div>
               <div style={{ flex: 1 }}>
                 <SearchableSelect 
                   value={filterMarca}
                   onChange={setFilterMarca}
                   options={[{ value: "", label: "Marca (Todas)" }, ...marcas.map(m => ({ value: m.id, label: m.nome }))]}
                   placeholder="Marca"
                 />
               </div>
               <div style={{ flex: 1 }}>
                 <SearchableSelect 
                   value={filterCategoria}
                   onChange={setFilterCategoria}
                   options={[{ value: "", label: "Categoria (Todas)" }, ...categorias.map(c => ({ value: c.id, label: c.nome }))]}
                   placeholder="Categoria"
                 />
               </div>
               <div style={{ flex: 1 }}>
                 <SearchableSelect 
                   value={filterTecido}
                   onChange={setFilterTecido}
                   options={[{ value: "", label: "Tecido (Todos)" }, ...tecidos.map(t => ({ value: t.id, label: t.nome }))]}
                   placeholder="Tecido"
                 />
               </div>
            </div>
           <input 
             className="cl-input" 
             placeholder="Pesquisar módulo..." 
             value={search} 
             onChange={e => setSearch(e.target.value)} 
             style={{ marginBottom: 12 }}
           />

           <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
             <table style={{ width: '100%' }}>
               <thead>
                 <tr style={{ borderBottom: '2px solid var(--border)' }}>
                   <th style={{ textAlign: 'left', padding: '12px 8px' }}>Módulo</th>
                   <th style={{ textAlign: 'right', padding: '12px 8px' }}></th>
                 </tr>
               </thead>
               <tbody>
                  {loading ? (
                    <tr><td colSpan={2} style={{ textAlign: 'center', padding: 20 }}>Carregando módulos...</td></tr>
                  ) : (
                    <>
                      {items.map(m => (
                        <tr key={m.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                          <td style={{ padding: '10px 8px' }}>
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                              {marcaMap.get(m.idMarca)?.imagem ? (
                                <img 
                                  src={getImgUrl(marcaMap.get(m.idMarca)?.imagem)} 
                                  alt="" 
                                  style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, background: 'rgba(255,255,255,0.05)' }} 
                                />
                              ) : (
                                <div style={{ width: 40, height: 40, borderRadius: 6, background: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.6rem', color: '#475569' }}>N/A</div>
                              )}
                              <div>
                                <div style={{ fontWeight: 600, color: '#e2e8f0' }}>{m.descricao}</div>
                                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                  Marca: <span style={{ color: '#cbd5e1' }}>{marcaMap.get(m.idMarca)?.nome || "N/A"}</span>
                                </div>
                                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Fornecedor: {fornMap.get(m.idFornecedor)}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right', padding: '10px 8px' }}>
                             <button className="btn btn-sm btn-primary" onClick={() => addToSelection(m)}>Adicionar</button>
                          </td>
                        </tr>
                      ))}
                      {items.length > 0 && totalModules > items.length && (
                        <tr>
                          <td colSpan={2} style={{ textAlign: 'center', padding: 12, color: '#94a3b8', fontSize: '0.8rem' }}>
                            Exibindo {items.length} de {totalModules} módulos. Use os filtros ou digite na busca acima para encontrar outros modelos.
                          </td>
                        </tr>
                      )}
                      {items.length === 0 && (
                        <tr><td colSpan={2} style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Nenhum módulo encontrado</td></tr>
                      )}
                    </>
                  )}
               </tbody>
             </table>
           </div>
        </div>

        {/* Right: Selected List */}
        <div className="card" style={{ padding: 16 }}>
           <h4 style={{ marginBottom: 12 }}>2. Itens Selecionados ({selectedItems.length})</h4>
           <div style={{ maxHeight: '600px', overflowY: 'auto' }}>
             <table style={{ width: '100%' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--border)' }}>
                    <th style={{ textAlign: 'left', padding: '12px 8px' }}>Módulo</th>
                    <th style={{ textAlign: 'right', padding: '12px 8px' }}>Frete ({currency})</th>
                    <th style={{ textAlign: 'left', padding: '12px 20px' }}>Valores (C/ Frete por Tecido)</th>
                    <th style={{ textAlign: 'center', padding: '12px 8px' }}></th>
                  </tr>
                </thead>
               <tbody>
                 {itemsWithCalculations.map(si => (
                   <tr key={si.tempId} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                     <td style={{ verticalAlign: 'top', padding: '12px 8px' }}>
                        <div style={{ display: 'flex', gap: 12 }}>
                          {marcaMap.get(si.modulo.idMarca)?.imagem ? (
                            <img 
                              src={getImgUrl(marcaMap.get(si.modulo.idMarca)?.imagem)} 
                              alt="" 
                              style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 8, background: 'rgba(255,255,255,0.05)' }} 
                            />
                          ) : (
                            <div style={{ width: 60, height: 60, borderRadius: 8, background: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', color: '#475569' }}>S/ Foto</div>
                          )}
                          <div>
                            <div style={{ fontWeight: 700, color: '#fff', fontSize: '1rem' }}>{si.modulo.descricao}</div>
                            <div style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: 4 }}>
                              Marca: <span style={{ color: '#cbd5e1' }}>{marcaMap.get(si.modulo.idMarca)?.nome || "N/A"}</span>
                            </div>
                          </div>
                        </div>
                     </td>
                     <td style={{ verticalAlign: 'top', textAlign: 'right', padding: '12px 8px', width: 140 }}>
                        <div style={{ color: '#60a5fa', fontWeight: 600, fontSize: '0.95rem' }}>
                          {currency === 'BRL' ? 'R$' : '$'} {fmt(si.freightDisp)}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 4 }}>FRETE UNITÁRIO</div>
                     </td>
                     <td style={{ verticalAlign: 'top', padding: '12px 8px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px', background: 'rgba(0,0,0,0.2)', padding: 8, borderRadius: 6 }}>
                          {si.modulo.modulosTecidos?.filter(mt => mt.flAtivo !== false).map(mt => (
                            <div key={`${si.tempId}_${mt.id}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', borderBottom: '1px solid rgba(255,255,255,0.03)', paddingBottom: 2 }}>
                              <span style={{ color: '#94a3b8' }}>{mt.tecido?.nome}:</span>
                              <span style={{ fontWeight: 600, color: '#fff', marginLeft: 8 }}>
                                {currency === 'BRL' ? 'R$' : '$'} {fmt(calcPriceWithFreight(si.modulo, mt.valorTecido, si.freightUSD))}
                              </span>
                            </div>
                          ))}
                        </div>
                     </td>
                     <td style={{ verticalAlign: 'top', textAlign: 'center', padding: '12px 8px', width: 50 }}>
                        <button className="btn-icon" onClick={() => removeFromSelection(si.tempId)} title="Remover" style={{ marginTop: 4 }}>
                          <Trash2 size={18} color="#ef4444" />
                        </button>
                     </td>
                   </tr>
                 ))}
                 {itemsWithCalculations.length === 0 && (
                   <tr>
                     <td colSpan={4} style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Nenhum item selecionado</td>
                   </tr>
                 )}
               </tbody>
             </table>
           </div>
        </div>

      </div>
    </div>
  );
}
