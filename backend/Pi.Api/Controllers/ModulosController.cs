using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Pi.Api.Data;
using Pi.Api.Models;
using Pi.Api.Services;

namespace Pi.Api.Controllers;

[ApiController]
[Route("api/pi/[controller]")]
public class ModulosController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly Services.ModuloExportService _exportService;
    private readonly CatalogCacheService _cache;

    public ModulosController(AppDbContext db, Services.ModuloExportService exportService, CatalogCacheService cache)
    {
        _db = db;
        _exportService = exportService;
        _cache = cache;
    }

    [HttpPost("excel")]
    public async Task<IActionResult> ExportExcel([FromBody] ModuloExportRequest request)
    {
        var query = _db.Modulos
            .AsNoTracking()
            .AsSplitQuery()
            .Include(m => m.Fornecedor)
            .Include(m => m.Categoria)
            .Include(m => m.ModulosTecidos.Where(mt => mt.FlAtivo))
                .ThenInclude(mt => mt.Tecido)
            .AsQueryable();

        if (request.Ids != null && request.Ids.Any())
        {
            query = query.Where(m => request.Ids.Contains(m.Id));
        }
        else
        {
            // Apply same filters as GetAll if no IDs provided
            if (!string.IsNullOrEmpty(request.Search))
            {
                var lower = request.Search.ToLower();
                query = query.Where(m => m.Descricao.ToLower().Contains(lower) ||
                                         m.Id.ToString().Contains(lower) ||
                                         (m.Marca != null && m.Marca.Nome.ToLower().Contains(lower)));
            }
            
            if (request.IdFornecedor.HasValue)
                query = query.Where(m => m.IdFornecedor == request.IdFornecedor);
            
            if (request.IdCategoria.HasValue)
                query = query.Where(m => m.IdCategoria == request.IdCategoria);
            
            if (request.IdMarca.HasValue)
                query = query.Where(m => m.IdMarca == request.IdMarca);

            if (request.IdTecido.HasValue)
                query = query.Where(m => m.ModulosTecidos.Any(mt => mt.IdTecido == request.IdTecido));

            if (request.Status == "ativos")
                query = query.Where(m => m.ModulosTecidos.Any(mt => mt.FlAtivo));
            else if (request.Status == "inativos")
                query = query.Where(m => m.ModulosTecidos.Any(mt => !mt.FlAtivo));
        }

        var modules = await query.ToListAsync();
        var marcasDict = await _cache.GetMarcasDictionaryAsync(_db);
        foreach (var m in modules)
        {
            if (marcasDict.TryGetValue(m.IdMarca, out var marca))
                m.Marca = marca;
        }
        
        // Load all configs to handle supplier-specific logic
        var configs = await _db.Configuracoes
            .AsNoTracking()
            .OrderByDescending(c => c.DataConfig)
            .ToListAsync();

        var fileBytes = _exportService.ExportToExcel(modules, request.Currency, request.Cotacao, configs, request.ValidityDays);
        return File(fileBytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "RelatorioModulos.xlsx");
    }

    [HttpPost("excel-price-list")]
    public async Task<IActionResult> ExportPriceListExcel([FromBody] PriceListExportRequest request)
    {
        var moduleIds = request.Items.Select(i => i.ModuloId).Distinct().ToList();
        
        var modules = await _db.Modulos
            .AsNoTracking()
            .AsSplitQuery()
            .Include(m => m.Fornecedor)
            .Include(m => m.Categoria)
            .Include(m => m.ModulosTecidos.Where(mt => mt.FlAtivo))
                .ThenInclude(mt => mt.Tecido)
            .Where(m => moduleIds.Contains(m.Id))
            .ToListAsync();

        var marcasDict = await _cache.GetMarcasDictionaryAsync(_db);
        foreach (var m in modules)
        {
            if (marcasDict.TryGetValue(m.IdMarca, out var marca))
                m.Marca = marca;
        }

        var modulesDict = modules.ToDictionary(m => m.Id);

        var itemsDto = new List<Services.ModuloExportService.PriceListItemDto>();
        foreach (var item in request.Items)
        {
            if (modulesDict.TryGetValue(item.ModuloId, out var mod))
            {
                itemsDto.Add(new Services.ModuloExportService.PriceListItemDto
                {
                    Modulo = mod,
                    ValorFreteRateadoUSD = item.ValorFreteRateadoUSD
                });
            }
        }
        
        var configs = await _db.Configuracoes
            .AsNoTracking()
            .OrderByDescending(c => c.DataConfig)
            .ToListAsync();

        var fileBytes = request.IsColinha
            ? _exportService.ExportColinhaToExcel(itemsDto, request.Currency, request.Cotacao, configs, request.ValidityDays, request.FreightType, request.PercentualAcrescimo)
            : _exportService.ExportPriceListToExcel(itemsDto, request.Currency, request.Cotacao, configs, request.ValidityDays, request.FreightType, request.PercentualAcrescimo);

        string fileName = request.IsColinha ? "ColinhaAbimad.xlsx" : "ListaDePrecos.xlsx";
        return File(fileBytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
    }

    public class ModuloExportRequest
    {
        public List<long>? Ids { get; set; }
        public string Currency { get; set; } = "BRL";
        public decimal Cotacao { get; set; }
        public string? Search { get; set; }
        public long? IdFornecedor { get; set; }
        public long? IdCategoria { get; set; }
        public long? IdMarca { get; set; }
        public long? IdTecido { get; set; }
        public string? Status { get; set; }
        public int ValidityDays { get; set; } = 30;
    }

    public class PriceListExportRequest
    {
        public List<PriceListItemRequest> Items { get; set; } = new();
        public string Currency { get; set; } = "BRL";
        public decimal Cotacao { get; set; }
        public int ValidityDays { get; set; } = 30;
        public string? FreightType { get; set; }
        public bool IsColinha { get; set; }
        public decimal PercentualAcrescimo { get; set; } = 0;
    }

    public class PriceListItemRequest
    {
        public long ModuloId { get; set; }
        public decimal ValorFreteRateadoUSD { get; set; }
    }

    private static decimal CalcM3(Modulo m)
        => Math.Round(m.Largura * m.Profundidade * m.Altura, 2);

    [HttpGet]
    public async Task<ActionResult<object>> GetAll(
        [FromQuery] string? search,
        [FromQuery] long? idFornecedor,
        [FromQuery] long? idCategoria,
        [FromQuery] long? idMarca,
        [FromQuery] long? idTecido,
        [FromQuery] string status = "ativos", // ativos, inativos, todos
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10)
    {
        // Nota de performance/Egress:
        // Usa AsSplitQuery() e não inclui Marca.Imagem na consulta SQL para evitar multiplicar
        // a coluna binária (bytea) pelas milhares de linhas de modulo_tecido no JOIN.
        // Os metadados da Marca (Id, Nome, Observacao, FlAtivo) são anexados do cache em memória.
        IQueryable<Modulo> query = _db.Modulos.AsNoTracking();

        if (status == "ativos")
        {
            query = query.Include(m => m.ModulosTecidos.Where(mt => mt.FlAtivo))
                         .ThenInclude(mt => mt.Tecido);
            query = query.Where(m => m.ModulosTecidos.Any(mt => mt.FlAtivo));
        }
        else if (status == "inativos")
        {
            query = query.Include(m => m.ModulosTecidos.Where(mt => !mt.FlAtivo))
                         .ThenInclude(mt => mt.Tecido);
            query = query.Where(m => m.ModulosTecidos.Any(mt => !mt.FlAtivo));
        }
        else
        {
            query = query.Include(m => m.ModulosTecidos)
                         .ThenInclude(mt => mt.Tecido);
        }

        // Filter Brands (always active) without selecting Marca.Imagem from DB
        query = query.Where(x => x.Marca != null && x.Marca.FlAtivo);

        if (!string.IsNullOrWhiteSpace(search))
        {
            var lower = search.Trim().ToLower();
            query = query.Where(x => x.Descricao.ToLower().Contains(lower) ||
                                     x.Id.ToString().Contains(lower) ||
                                     (x.Marca != null && x.Marca.Nome.ToLower().Contains(lower)));
        }
        if (idFornecedor.HasValue) query = query.Where(x => x.IdFornecedor == idFornecedor.Value);
        if (idCategoria.HasValue) query = query.Where(x => x.IdCategoria == idCategoria.Value);
        if (idMarca.HasValue) query = query.Where(x => x.IdMarca == idMarca.Value);
        if (idTecido.HasValue) query = query.Where(x => x.ModulosTecidos.Any(mt => mt.IdTecido == idTecido.Value));

        var total = await query.CountAsync();

        var items = await query
            .AsSplitQuery()
            .OrderByDescending(x => x.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync();

        var marcasLightDict = await _cache.GetMarcasLightDictionaryAsync(_db);
        foreach (var item in items)
        {
            if (marcasLightDict.TryGetValue(item.IdMarca, out var marcaLight))
                item.Marca = marcaLight;
        }

        return Ok(new
        {
            items,
            total,
            page,
            pageSize,
            totalPages = (int)Math.Ceiling(total / (double)pageSize)
        });
    }

    [HttpGet("filters")]
    public async Task<ActionResult<object>> GetFilters(
        [FromQuery] long? idFornecedor,
        [FromQuery] long? idCategoria,
        [FromQuery] long? idMarca,
        [FromQuery] long? idTecido,
        [FromQuery] bool includeImages = true)
    {
        // Helper to apply filters EXCEPT the one being loaded (exclusion logic)
        IQueryable<Modulo> ApplyFilters(IQueryable<Modulo> q, string exclude)
        {
             if (exclude != "fornecedor" && idFornecedor.HasValue) q = q.Where(x => x.IdFornecedor == idFornecedor.Value);
             if (exclude != "categoria" && idCategoria.HasValue) q = q.Where(x => x.IdCategoria == idCategoria.Value);
             if (exclude != "marca" && idMarca.HasValue) q = q.Where(x => x.IdMarca == idMarca.Value);
             if (exclude != "tecido" && idTecido.HasValue) q = q.Where(x => x.ModulosTecidos.Any(mt => mt.IdTecido == idTecido.Value));
             return q;
        }

        // Available Fornecedores
        var qForn = _db.Modulos.AsNoTracking();
        qForn = ApplyFilters(qForn, "fornecedor");
        var fornecedores = await qForn
            .Select(x => x.Fornecedor)
            .Where(x => x != null)
            .Distinct()
            .OrderBy(x => x!.Nome)
            .ToListAsync();

        // Available Categorias
        var qCat = _db.Modulos.AsNoTracking();
        qCat = ApplyFilters(qCat, "categoria");
        var categorias = await qCat
            .Select(x => x.Categoria)
            .Where(x => x != null)
            .Distinct()
            .OrderBy(x => x!.Nome)
            .ToListAsync();

        // Available Marcas: consulta apenas os IDs no banco e hidrata Nome/Imagem do cache em memória
        IQueryable<Modulo> qMarca = _db.Modulos.AsNoTracking();
        qMarca = ApplyFilters(qMarca, "marca");
        var marcaIds = await qMarca
            .Where(x => x.Marca != null && x.Marca.FlAtivo)
            .Select(x => x.IdMarca)
            .Distinct()
            .ToListAsync();

        var marcasDict = await _cache.GetMarcasDictionaryAsync(_db);
        var marcas = marcaIds
            .Where(id => marcasDict.ContainsKey(id))
            .Select(id => marcasDict[id])
            .OrderBy(x => x.Nome)
            .Select(x => new { x.Id, x.Nome, Imagem = includeImages ? x.Imagem : null })
            .ToList();

        // Available Tecidos (via ModuloTecido)
        var qTec = _db.ModulosTecidos.AsNoTracking().Include(mt => mt.Tecido).AsQueryable();
        // Manually apply parent filters to the junction query 
        if (idFornecedor.HasValue) qTec = qTec.Where(mt => mt.Modulo != null && mt.Modulo.IdFornecedor == idFornecedor.Value);
        if (idCategoria.HasValue) qTec = qTec.Where(mt => mt.Modulo != null && mt.Modulo.IdCategoria == idCategoria.Value);
        if (idMarca.HasValue) qTec = qTec.Where(mt => mt.Modulo != null && mt.Modulo.IdMarca == idMarca.Value);
        // exclude "tecido" -> we don't filter by idTecido here, naturally

        var tecidos = await qTec
            .Select(mt => mt.Tecido)
            .Where(x => x != null)
            .Distinct()
            .OrderBy(x => x!.Nome)
            .ToListAsync();

        return Ok(new { fornecedores, categorias, marcas, tecidos });
    }

    [HttpGet("{id:long}")]
    public async Task<ActionResult<Modulo>> GetById(long id)
    {
        var item = await _db.Modulos
            .AsNoTracking()
            .AsSplitQuery()
            .Include(m => m.ModulosTecidos)
                .ThenInclude(mt => mt.Tecido)
            .FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        var marcasDict = await _cache.GetMarcasDictionaryAsync(_db);
        if (marcasDict.TryGetValue(item.IdMarca, out var marca))
            item.Marca = marca;

        return item;
    }

    [HttpPost]
    public async Task<ActionResult<Modulo>> Create([FromBody] Modulo input)
    {
        input.M3 = CalcM3(input);

        _db.Modulos.Add(input);
        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();

        return CreatedAtAction(nameof(GetById), new { id = input.Id }, input);
    }

    [HttpPut("{id:long}")]
    public async Task<IActionResult> Update(long id, [FromBody] Modulo input)
    {
        var item = await _db.Modulos.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        item.IdFornecedor = input.IdFornecedor;
        item.IdCategoria = input.IdCategoria;
        item.IdMarca = input.IdMarca;
        item.Descricao = input.Descricao;

        item.Largura = input.Largura;
        item.Profundidade = input.Profundidade;
        item.Altura = input.Altura;
        item.Pa = input.Pa;

        item.M3 = CalcM3(item);

        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();
        return NoContent();
    }

    [HttpDelete("{id:long}")]
    public async Task<IActionResult> Delete(long id)
    {
        var item = await _db.Modulos.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        _db.Modulos.Remove(item);
        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();
        return NoContent();
    }
}
