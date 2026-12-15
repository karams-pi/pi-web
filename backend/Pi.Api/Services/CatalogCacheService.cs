using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Pi.Api.Data;
using Pi.Api.Models;

namespace Pi.Api.Services;

/// <summary>
/// Cache em memória thread-safe para reduzir drasticamente o Egress (tráfego de rede)
/// no Supabase/PostgreSQL, evitando transferências repetitivas de imagens binárias (pi.marca)
/// e do catálogo ativo de preços (pi.modulo_tecido).
/// </summary>
public class CatalogCacheService
{
    private const string MarcasKey = "catalog:marcas:full";
    private const string MarcasDictKey = "catalog:marcas:dict";
    private const string MarcasLightDictKey = "catalog:marcas:light-dict";
    private const string ModulosTecidosAtivosKey = "catalog:modulos-tecidos:ativos";

    private static readonly TimeSpan CacheDuration = TimeSpan.FromMinutes(30);

    private readonly IMemoryCache _cache;
    private readonly SemaphoreSlim _marcasLock = new(1, 1);
    private readonly SemaphoreSlim _modulosTecidosLock = new(1, 1);

    public CatalogCacheService(IMemoryCache cache)
    {
        _cache = cache;
    }

    public async Task<IReadOnlyList<Marca>> GetMarcasAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(MarcasKey, out IReadOnlyList<Marca>? cached) && cached is not null)
            return cached;

        await _marcasLock.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue(MarcasKey, out cached) && cached is not null)
                return cached;

            var marcas = await db.Marcas
                .AsNoTracking()
                .OrderBy(x => x.Id)
                .ToListAsync(ct);

            var fullDict = marcas.ToDictionary(x => x.Id);
            var lightDict = marcas.ToDictionary(
                x => x.Id,
                x => new Marca
                {
                    Id = x.Id,
                    Nome = x.Nome,
                    Observacao = x.Observacao,
                    FlAtivo = x.FlAtivo,
                    Imagem = null
                });

            var options = new MemoryCacheEntryOptions
            {
                AbsoluteExpirationRelativeToNow = CacheDuration
            };

            _cache.Set<IReadOnlyList<Marca>>(MarcasKey, marcas, options);
            _cache.Set<IReadOnlyDictionary<long, Marca>>(MarcasDictKey, fullDict, options);
            _cache.Set<IReadOnlyDictionary<long, Marca>>(MarcasLightDictKey, lightDict, options);

            return marcas;
        }
        finally
        {
            _marcasLock.Release();
        }
    }

    public async Task<IReadOnlyDictionary<long, Marca>> GetMarcasDictionaryAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(MarcasDictKey, out IReadOnlyDictionary<long, Marca>? cached) && cached is not null)
            return cached;

        await GetMarcasAsync(db, ct);
        return _cache.Get<IReadOnlyDictionary<long, Marca>>(MarcasDictKey)
               ?? new Dictionary<long, Marca>();
    }

    public async Task<IReadOnlyDictionary<long, Marca>> GetMarcasLightDictionaryAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(MarcasLightDictKey, out IReadOnlyDictionary<long, Marca>? cached) && cached is not null)
            return cached;

        await GetMarcasAsync(db, ct);
        return _cache.Get<IReadOnlyDictionary<long, Marca>>(MarcasLightDictKey)
               ?? new Dictionary<long, Marca>();
    }

    public async Task<IReadOnlyList<object>> GetModulosTecidosAtivosAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(ModulosTecidosAtivosKey, out IReadOnlyList<object>? cached) && cached is not null)
            return cached;

        await _modulosTecidosLock.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue(ModulosTecidosAtivosKey, out cached) && cached is not null)
                return cached;

            var list = await db.ModulosTecidos
                .Where(x => x.FlAtivo)
                .AsNoTracking()
                .OrderBy(x => x.Id)
                .Select(x => (object)new
                {
                    x.Id,
                    x.IdModulo,
                    x.IdTecido,
                    x.ValorTecido,
                    x.CodigoModuloTecido,
                    Modulo = new
                    {
                        x.Modulo!.Id,
                        x.Modulo.Descricao,
                        Categoria = new { x.Modulo.Categoria!.Id, x.Modulo.Categoria.Nome },
                        Fornecedor = new { x.Modulo.Fornecedor!.Id, x.Modulo.Fornecedor.Nome },
                        Marca = new { x.Modulo.Marca!.Id, x.Modulo.Marca.Nome },
                        x.Modulo.Largura,
                        x.Modulo.Profundidade,
                        x.Modulo.Altura,
                        x.Modulo.Pa,
                        x.Modulo.M3
                    },
                    Tecido = new { x.Tecido!.Id, x.Tecido.Nome }
                })
                .ToListAsync(ct);

            var options = new MemoryCacheEntryOptions
            {
                AbsoluteExpirationRelativeToNow = CacheDuration
            };

            _cache.Set<IReadOnlyList<object>>(ModulosTecidosAtivosKey, list, options);
            return list;
        }
        finally
        {
            _modulosTecidosLock.Release();
        }
    }

    public void InvalidateMarcas()
    {
        _cache.Remove(MarcasKey);
        _cache.Remove(MarcasDictKey);
        _cache.Remove(MarcasLightDictKey);
        _cache.Remove(ModulosTecidosAtivosKey);
    }

    public void InvalidateModulosTecidos()
    {
        _cache.Remove(ModulosTecidosAtivosKey);
    }

    public void InvalidateAll()
    {
        InvalidateMarcas();
        InvalidateModulosTecidos();
    }
}
