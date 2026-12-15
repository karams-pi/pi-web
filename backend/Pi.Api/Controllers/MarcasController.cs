using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Pi.Api.Data;
using Pi.Api.Models;
using Pi.Api.Services;

namespace Pi.Api.Controllers;

[ApiController]
[Route("api/pi/[controller]")]
public class MarcasController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly CatalogCacheService _cache;

    public MarcasController(AppDbContext db, CatalogCacheService cache)
    {
        _db = db;
        _cache = cache;
    }

    [HttpGet]
    public async Task<ActionResult<IEnumerable<Marca>>> GetAll()
        => Ok(await _cache.GetMarcasAsync(_db));

    [HttpGet("{id:long}")]
    public async Task<ActionResult<Marca>> GetById(long id)
    {
        var dict = await _cache.GetMarcasDictionaryAsync(_db);
        return dict.TryGetValue(id, out var item) ? item : NotFound();
    }

    [HttpPost]
    public async Task<ActionResult<Marca>> Create([FromBody] Marca input)
    {
        _db.Marcas.Add(input);
        await _db.SaveChangesAsync();
        _cache.InvalidateMarcas();
        return CreatedAtAction(nameof(GetById), new { id = input.Id }, input);
    }

    [HttpPut("{id:long}")]
    public async Task<IActionResult> Update(long id, [FromBody] Marca input)
    {
        var item = await _db.Marcas.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        item.Nome = input.Nome;
        item.Imagem = input.Imagem;
        item.Observacao = input.Observacao;
        item.FlAtivo = input.FlAtivo;

        await _db.SaveChangesAsync();
        _cache.InvalidateMarcas();
        return NoContent();
    }

    [HttpDelete("{id:long}")]
    public async Task<IActionResult> Delete(long id)
    {
        var item = await _db.Marcas.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        _db.Marcas.Remove(item);
        await _db.SaveChangesAsync();
        _cache.InvalidateMarcas();
        return NoContent();
    }
}
