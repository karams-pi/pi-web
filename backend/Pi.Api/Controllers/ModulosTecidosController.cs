using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Pi.Api.Data;
using Pi.Api.Models;
using Pi.Api.Services;

namespace Pi.Api.Controllers;

[ApiController]
[Route("api/pi/[controller]")]
public class ModulosTecidosController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly CatalogCacheService _cache;

    public ModulosTecidosController(AppDbContext db, CatalogCacheService cache)
    {
        _db = db;
        _cache = cache;
    }

    [HttpGet]
    public async Task<ActionResult<object>> GetAll()
    {
        var list = await _cache.GetModulosTecidosAtivosAsync(_db);
        return Ok(list);
    }

    [HttpGet("{id:long}")]
    public async Task<ActionResult<ModuloTecido>> GetById(long id)
    {
        var item = await _db.ModulosTecidos.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        return item is null ? NotFound() : item;
    }

    [HttpPost]
    public async Task<ActionResult<ModuloTecido>> Create([FromBody] ModuloTecido input)
    {
        _db.ModulosTecidos.Add(input);
        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();
        return CreatedAtAction(nameof(GetById), new { id = input.Id }, input);
    }

    [HttpPut("{id:long}")]
    public async Task<IActionResult> Update(long id, [FromBody] ModuloTecido input)
    {
        var item = await _db.ModulosTecidos.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        item.IdModulo = input.IdModulo;
        item.IdTecido = input.IdTecido;
        item.ValorTecido = input.ValorTecido;

        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();
        return NoContent();
    }

    [HttpDelete("{id:long}")]
    public async Task<IActionResult> Delete(long id)
    {
        var item = await _db.ModulosTecidos.FirstOrDefaultAsync(x => x.Id == id);
        if (item is null) return NotFound();

        _db.ModulosTecidos.Remove(item);
        await _db.SaveChangesAsync();
        _cache.InvalidateModulosTecidos();
        return NoContent();
    }
}
